import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { callGemini, getDailyBudgetStatus, type GeminiContent } from '../gemini/client';
import { formatCalibrationSummary, type EstimationStatRow } from '../lib/estimator';
import {
  executeConfirmedProposal,
  formatMappingsSummary,
  loadMappingsWithStatus,
} from '../google/executor';
import { fetchLiveCalendarEvents } from '../google/sync';
import { fetchReadableWebPage } from '../lib/webfetch';
import { decryptJson } from '../lib/crypto';
import { fetchGmailSummaries, type GmailSummary, type ImapCredentials } from '../imap/client';
import { listStoredFiles } from './files';
import {
  buildIntakeSystemPrompt,
  countQuestionsAsked,
  INTAKE_RESPONSE_SCHEMA,
  normalizeIntakeTurn,
  type IntakeProposal,
  type IntakeTurn,
} from '../gemini/intake';

export const chatRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const DEFAULT_PRIMARY_MODEL = 'gemini-flash-latest';
const DEFAULT_LITE_MODEL = 'gemini-flash-lite-latest';
const DEFAULT_BUDGET_RPD = 60;

async function loadGeminiSettings(db: D1Database) {
  const rows = await db
    .prepare(
      "SELECT key, value FROM settings WHERE key IN ('model_primary', 'model_lite', 'budget_rpd', 'tz')",
    )
    .all<{ key: string; value: string }>();

  const map = new Map<string, string>();
  for (const row of rows.results ?? []) {
    map.set(row.key, row.value);
  }

  const parsedBudget = Number.parseInt(map.get('budget_rpd') ?? '', 10);
  return {
    modelPrimary: map.get('model_primary')?.trim() || DEFAULT_PRIMARY_MODEL,
    modelLite: map.get('model_lite')?.trim() || DEFAULT_LITE_MODEL,
    budgetRpd: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : DEFAULT_BUDGET_RPD,
    tz: map.get('tz')?.trim() || 'UTC',
  };
}

function formatHistoryForGemini(rows: Array<{ role: string; content: string }>): GeminiContent[] {
  const contents: GeminiContent[] = [];
  for (const row of rows) {
    if (row.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: row.content }] });
    } else if (row.role === 'agent') {
      contents.push({ role: 'model', parts: [{ text: row.content }] });
    }
  }
  return contents;
}

chatRoutes.get('/api/chat/threads', requireAuth, async (c) => {
  const result = await c.env.DB.prepare(
    `SELECT
       m.thread_id,
       COUNT(*) AS message_count,
       MAX(m.created_at) AS last_message_at,
       (
         SELECT cm.content
         FROM chat_messages cm
         WHERE cm.thread_id = m.thread_id AND cm.role = 'user'
         ORDER BY cm.created_at ASC
         LIMIT 1
       ) AS preview
     FROM chat_messages m
     GROUP BY m.thread_id
     ORDER BY last_message_at DESC
     LIMIT 25`,
  ).all<{
    thread_id: string;
    message_count: number;
    last_message_at: string;
    preview: string | null;
  }>();

  return ok(
    c,
    (result.results ?? []).map((row) => ({
      threadId: row.thread_id,
      messageCount: Number(row.message_count),
      lastMessageAt: row.last_message_at,
      preview: (row.preview ?? 'Untitled thread').slice(0, 80),
    })),
  );
});

chatRoutes.get('/api/chat/messages', requireAuth, async (c) => {
  const threadId = c.req.query('thread_id')?.trim();
  const cfg = await loadGeminiSettings(c.env.DB);
  const budget = await getDailyBudgetStatus(c.env.DB, cfg.budgetRpd);

  if (!threadId) {
    return ok(c, { threadId: null, messages: [], budget });
  }

  const rows = await c.env.DB.prepare(
    'SELECT id, thread_id, role, content, created_at FROM chat_messages WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC',
  )
    .bind(threadId)
    .all<{ id: string; thread_id: string; role: string; content: string; created_at: string }>();

  const messages = (rows.results ?? []).map((row) => {
    if (row.role === 'agent') {
      try {
        return {
          id: row.id,
          threadId: row.thread_id,
          role: row.role as 'agent',
          turn: JSON.parse(row.content) as IntakeTurn,
          createdAt: row.created_at,
        };
      } catch {
        return {
          id: row.id,
          threadId: row.thread_id,
          role: row.role as 'agent',
          turn: { kind: 'smalltalk', text: row.content } as IntakeTurn,
          createdAt: row.created_at,
        };
      }
    }
    return {
      id: row.id,
      threadId: row.thread_id,
      role: row.role as 'user',
      text: row.content,
      createdAt: row.created_at,
    };
  });

  return ok(c, { threadId, messages, budget });
});

chatRoutes.post('/api/chat', requireAuth, async (c) => {
  let body: { thread_id?: unknown; message?: unknown };
  try {
    body = (await c.req.json()) as { thread_id?: unknown; message?: unknown };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) {
    return err(c, 'Message is required', 400);
  }
  if (message.length > 4000) {
    return err(c, 'Message is too long (max 4000 characters)', 400);
  }

  const threadId =
    typeof body.thread_id === 'string' && body.thread_id.trim().length > 0
      ? body.thread_id.trim()
      : crypto.randomUUID();

  const userMsgId = crypto.randomUUID();
  const userCreatedAt = new Date().toISOString();

  await c.env.DB.prepare(
    'INSERT INTO chat_messages (id, thread_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(userMsgId, threadId, 'user', message, userCreatedAt)
    .run();

  const historyRows = await c.env.DB.prepare(
    'SELECT role, content FROM chat_messages WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC',
  )
    .bind(threadId)
    .all<{ role: string; content: string }>();

  const history = historyRows.results ?? [];
  const questionsAsked = countQuestionsAsked(history);
  const cfg = await loadGeminiSettings(c.env.DB);
  const statRows = await c.env.DB.prepare(
    'SELECT scope, n, mu_log_ratio, var_log_ratio FROM estimation_stats',
  ).all<EstimationStatRow>();
  const mappings = await loadMappingsWithStatus(c.env.DB);
  const openTasks = await c.env.DB.prepare(
    "SELECT title, due_at, est_cal_min FROM tasks WHERE status IN ('open', 'in_progress') ORDER BY COALESCE(priority,0) DESC, due_at ASC LIMIT 10",
  ).all<{ title: string; due_at: string | null; est_cal_min: number | null }>();
  const taskContext =
    (openTasks.results ?? []).length > 0
      ? `Open tasks (top 10):\n${(openTasks.results ?? [])
          .map((t) => `- ${t.title}${t.est_cal_min ? ` (~${t.est_cal_min}m)` : ''}${t.due_at ? ` due ${t.due_at.slice(0, 10)}` : ''}`)
          .join('\n')}`
      : 'Open tasks: none.';

  // P6 extra context: pasted URLs, Gmail unread summaries, and uploaded R2 files.
  const extraContextSections: string[] = [];

  // Live Google Calendar events (next 7 days) + explicit connection status
  try {
    const calRes = await fetchLiveCalendarEvents(c.env, 7);
    if (calRes.googleConnected) {
      if (calRes.events.length > 0) {
        const lines = calRes.events.slice(0, 20).map(
          (e) => `- ${e.start.slice(0, 16).replace('T', ' ')} -> ${e.end.slice(11, 16)} | ${e.summary} (${e.calendarName})`,
        );
        extraContextSections.push(
          `[Google Calendar — next 7 days (${calRes.events.length} events)]\n${lines.join('\n')}`,
        );
      } else {
        extraContextSections.push(
          '[Google Calendar: connected and active, 0 events scheduled in the next 7 days.]',
        );
      }
    }
  } catch {
    // Non-fatal
  }

  const urls = Array.from(new Set(message.match(/https?:\/\/[^\s<>")]+/g) ?? [])).slice(0, 2);
  for (const url of urls) {
    try {
      const page = await fetchReadableWebPage(url, 6000);
      extraContextSections.push(
        `[Fetched webpage: ${page.title} (${page.finalUrl})]\n${page.text}`,
      );
    } catch (e) {
      extraContextSections.push(
        `[Webfetch failed for ${url}: ${e instanceof Error ? e.message : 'unavailable'}]`,
      );
    }
  }

  if (/\b(gmail|email|emails|inbox|unread|mail)\b/i.test(message)) {
    const gmailConns = await c.env.DB.prepare(
      "SELECT id, label, encrypted_blob FROM connections WHERE kind = 'gmail_imap'",
    ).all<{ id: string; label: string; encrypted_blob: string | null }>();
    const list = gmailConns.results ?? [];
    if (list.length === 0) {
      extraContextSections.push(
        '[Gmail: no Gmail IMAP connection configured yet. Tell the user to add one in Settings → Connections using an App Password.]',
      );
    } else {
      const lines: string[] = [];
      for (const conn of list) {
        const cached = await c.env.KV.get(`gmail_cache:${conn.id}`);
        let msgs: GmailSummary[] | null = null;
        if (cached) {
          try {
            msgs = JSON.parse(cached) as GmailSummary[];
          } catch {
            msgs = null;
          }
        }
        if (!msgs && conn.encrypted_blob) {
          try {
            const creds = await decryptJson<ImapCredentials>(conn.encrypted_blob, c.env.TOKEN_ENC_KEY);
            const synced = await fetchGmailSummaries(creds, { limit: 10, unseenOnly: true, sinceDays: 14 });
            msgs = synced.messages;
            if (msgs.length > 0) {
              await c.env.KV.put(`gmail_cache:${conn.id}`, JSON.stringify(msgs), { expirationTtl: 600 });
            }
            if (synced.error) lines.push(`${conn.label}: ${synced.error}`);
          } catch (e) {
            lines.push(`${conn.label}: failed (${e instanceof Error ? e.message : 'error'})`);
          }
        }
        if (msgs && msgs.length > 0) {
          lines.push(`${conn.label} (${msgs.length} unread):`);
          for (const m of msgs.slice(0, 10)) {
            lines.push(`- From: ${m.from} | Subject: ${m.subject} | ${m.snippet.slice(0, 120)}`);
          }
        } else if (msgs) {
          lines.push(`${conn.label}: no unread messages in the last 14 days.`);
        }
      }
      extraContextSections.push(`[Gmail unread summaries]\n${lines.join('\n')}`);
    }
  }

  try {
    const { files } = await listStoredFiles(c.env.FILES);
    if (files.length > 0) {
      extraContextSections.push(
        `[Uploaded files in R2: ${files.map((f) => f.name).slice(0, 15).join(', ')}]`,
      );
      const lowerMsg = message.toLowerCase();
      const matched = files.filter(
        (f) =>
          f.hasText &&
          (lowerMsg.includes(f.name.toLowerCase()) ||
            lowerMsg.includes(f.name.replace(/\.[^.]+$/, '').toLowerCase())),
      );
      const targets =
        matched.length > 0
          ? matched.slice(0, 2)
          : /\b(file|files|upload|uploaded|notes|csv|document|pdf|attachment)\b/i.test(message)
            ? files.filter((f) => f.hasText).slice(0, 2)
            : [];

      let budgetChars = 8000;
      for (const f of targets) {
        if (budgetChars <= 0) break;
        const textObj = await c.env.FILES.get(`files_text/${f.id}.txt`);
        if (!textObj) continue;
        const excerpt = (await textObj.text()).slice(0, budgetChars);
        budgetChars -= excerpt.length;
        extraContextSections.push(`[File excerpt: ${f.name}]\n${excerpt}`);
      }
    }
  } catch {
    // Non-fatal if R2 listing fails.
  }

  const systemInstruction = [
    buildIntakeSystemPrompt(questionsAsked, {
      todayIso: new Date().toISOString(),
      tz: cfg.tz,
    }),
    '',
    formatCalibrationSummary(statRows.results ?? []),
    '',
    formatMappingsSummary(mappings),
    '',
    taskContext,
    ...(extraContextSections.length > 0 ? ['', ...extraContextSections] : []),
  ].join('\n');

  return streamSSE(c, async (stream) => {
    await stream.writeSSE({
      event: 'status',
      data: JSON.stringify({
        phase: 'thinking',
        threadId,
        userMessageId: userMsgId,
        questionsAsked,
      }),
    });

    const result = await callGemini({
      db: c.env.DB,
      apiKey: c.env.GEMINI_API_KEY,
      purpose: 'chat',
      modelPrimary: cfg.modelPrimary,
      modelLite: cfg.modelLite,
      budgetRpd: cfg.budgetRpd,
      systemInstruction,
      contents: formatHistoryForGemini(history),
      responseMimeType: 'application/json',
      responseSchema: INTAKE_RESPONSE_SCHEMA,
      temperature: 0.4,
    });

    if (!result.ok) {
      await stream.writeSSE({
        event: 'error',
        data: JSON.stringify({
          code: result.code,
          error: result.error,
          queued: result.code === 'RATE_LIMITED',
          threadId,
          budget: result.budget,
        }),
      });
      await stream.writeSSE({ event: 'done', data: '{}' });
      return;
    }

    if (result.downgraded) {
      await stream.writeSSE({
        event: 'status',
        data: JSON.stringify({
          phase: 'downgraded',
          model: result.model,
        }),
      });
    }

    const turn = normalizeIntakeTurn(result.text, questionsAsked, message);
    const agentMsgId = crypto.randomUUID();
    const agentCreatedAt = new Date().toISOString();

    await c.env.DB.prepare(
      'INSERT INTO chat_messages (id, thread_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(agentMsgId, threadId, 'agent', JSON.stringify(turn), agentCreatedAt)
      .run();

    await stream.writeSSE({
      event: 'message',
      data: JSON.stringify({
        id: agentMsgId,
        threadId,
        turn,
        model: result.model,
        downgraded: result.downgraded,
        latencyMs: result.latencyMs,
        createdAt: agentCreatedAt,
        budget: result.budget,
      }),
    });
    await stream.writeSSE({ event: 'done', data: '{}' });
  });
});

chatRoutes.post('/api/chat/proposal/confirm', requireAuth, async (c) => {
  let body: { thread_id?: unknown; proposal?: unknown };
  try {
    body = (await c.req.json()) as { thread_id?: unknown; proposal?: unknown };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const threadId = typeof body.thread_id === 'string' ? body.thread_id.trim() : '';
  if (!threadId) {
    return err(c, 'thread_id is required', 400);
  }

  if (!body.proposal || typeof body.proposal !== 'object') {
    return err(c, 'proposal is required', 400);
  }

  const proposal = body.proposal as Partial<IntakeProposal>;
  const title = typeof proposal.title === 'string' ? proposal.title.trim() : '';
  const subtasks = Array.isArray(proposal.subtasks) ? proposal.subtasks : [];
  if (!title || subtasks.length === 0) {
    return err(c, 'Proposal needs a title and at least one subtask', 400);
  }

  const exec = await executeConfirmedProposal(c.env, {
    title,
    subtasks: subtasks as IntakeProposal['subtasks'],
    calendar_blocks: Array.isArray(proposal.calendar_blocks) ? proposal.calendar_blocks : [],
    sheet_writes: Array.isArray(proposal.sheet_writes) ? proposal.sheet_writes : [],
    questions_remaining: 0,
  });

  const recapLines = [
    `Confirmed "${title}": created ${exec.tasksCreated.length} task${exec.tasksCreated.length === 1 ? '' : 's'}.`,
  ];
  if (exec.googleWrites.length > 0) {
    recapLines.push('External writes:');
    for (const w of exec.googleWrites) {
      recapLines.push(`- ${w.kind}: ${w.title}${w.link ? ` (${w.link})` : w.detail ? ` (${w.detail})` : ''}`);
    }
  }
  if (exec.failures.length > 0) {
    recapLines.push('Skipped / failed:');
    for (const f of exec.failures) {
      recapLines.push(`- ${f.target}: ${f.error}`);
    }
  }

  const ackTurn: IntakeTurn = {
    kind: 'ack',
    text: recapLines.join('\n'),
  };

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO chat_messages (id, thread_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(id, threadId, 'agent', JSON.stringify(ackTurn), new Date().toISOString())
    .run();

  return ok(c, {
    confirmed: true,
    writesExecuted: exec.googleWrites.length > 0,
    tasksCreated: exec.tasksCreated,
    googleWrites: exec.googleWrites,
    failures: exec.failures,
    ackId: id,
    message: ackTurn.text,
  });
});
