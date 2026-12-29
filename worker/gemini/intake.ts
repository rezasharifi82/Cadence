export const MAX_INTAKE_QUESTIONS = 5;

export const INTAKE_SYSTEM_PROMPT = `You are Cadence, a calm, precise planner. You help the user turn fuzzy intentions into concrete, scheduled work.
Ask ONE question per turn. Never more. Maximum 5 questions total before you MUST produce a proposal with your best assumptions explicitly listed.
You must know before proposing: (a) concrete outcome, (b) deadline or none, (c) rough effort per subtask, (d) where it should be recorded (tasks/calendar/sheet — default: tasks + calendar blocks for anything >30 min).
Use get_context (tools below) to check today's schedule, open tasks, and calibration factors BEFORE estimating. Never guess durations blind — always apply the calibration factors (Section 8) and say the adjusted estimate in plain words ("~45–60 min").
Proposals are editable cards; after the user confirms via the Confirm button, the backend executes writes (Section 7.4) and you give a short recap with links (Google Tasks link, Calendar event link).
Tone: short sentences, concrete numbers, no hype words, no emoji spam, no exclamation marks. You are a film narrator, not a marketer.`;

export type QuestionTopic =
  | 'deadline'
  | 'scope'
  | 'effort'
  | 'priority'
  | 'destination'
  | 'context';

export type IntakeTarget = 'tasks' | 'calendar' | 'sheet';

export interface IntakeQuestion {
  topic: QuestionTopic;
  hint: string;
  chips?: string[];
}

export interface IntakeSubtask {
  title: string;
  est_raw_min: number;
  category: string;
  complexity: number;
  due?: string;
  targets: IntakeTarget[];
}

export interface IntakeCalendarBlock {
  title: string;
  start: string;
  end: string;
}

export interface IntakeSheetWrite {
  mapping_id: string;
  row: Record<string, string>;
}

export interface IntakeProposal {
  title: string;
  subtasks: IntakeSubtask[];
  calendar_blocks: IntakeCalendarBlock[];
  sheet_writes: IntakeSheetWrite[];
  assumptions?: string[];
  questions_remaining: number;
}

export interface IntakeTurn {
  kind: 'question' | 'proposal' | 'ack' | 'smalltalk';
  text: string;
  question?: IntakeQuestion;
  proposal?: IntakeProposal;
}

export interface StoredChatRow {
  role: string;
  content: string;
}

const VALID_TOPICS = new Set<QuestionTopic>([
  'deadline',
  'scope',
  'effort',
  'priority',
  'destination',
  'context',
]);

const VALID_TARGETS = new Set<IntakeTarget>(['tasks', 'calendar', 'sheet']);

export const INTAKE_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    kind: {
      type: 'STRING',
      enum: ['question', 'proposal', 'ack', 'smalltalk'],
    },
    text: {
      type: 'STRING',
    },
    question: {
      type: 'OBJECT',
      properties: {
        topic: {
          type: 'STRING',
          enum: ['deadline', 'scope', 'effort', 'priority', 'destination', 'context'],
        },
        hint: { type: 'STRING' },
        chips: {
          type: 'ARRAY',
          items: { type: 'STRING' },
        },
      },
      required: ['topic', 'hint'],
    },
    proposal: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING' },
        subtasks: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              est_raw_min: { type: 'INTEGER' },
              category: { type: 'STRING' },
              complexity: { type: 'INTEGER' },
              due: { type: 'STRING' },
              targets: {
                type: 'ARRAY',
                items: { type: 'STRING', enum: ['tasks', 'calendar', 'sheet'] },
              },
            },
            required: ['title', 'est_raw_min', 'category', 'complexity', 'targets'],
          },
        },
        calendar_blocks: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              start: { type: 'STRING' },
              end: { type: 'STRING' },
            },
            required: ['title', 'start', 'end'],
          },
        },
        assumptions: {
          type: 'ARRAY',
          items: { type: 'STRING' },
        },
        questions_remaining: { type: 'INTEGER' },
      },
      required: ['title', 'subtasks', 'calendar_blocks', 'questions_remaining'],
    },
  },
  required: ['kind', 'text'],
};

export function countQuestionsAsked(messages: StoredChatRow[]): number {
  let count = 0;
  for (const msg of messages) {
    if (msg.role !== 'agent') continue;
    try {
      const parsed = JSON.parse(msg.content) as Partial<IntakeTurn>;
      if (parsed && parsed.kind === 'question') {
        count += 1;
      }
    } catch {
      // Ignore malformed historical messages.
    }
  }
  return count;
}

export function buildIntakeSystemPrompt(
  questionsAsked: number,
  extraContext?: { todayIso?: string; tz?: string },
): string {
  const remaining = Math.max(0, MAX_INTAKE_QUESTIONS - questionsAsked);
  const lines = [
    INTAKE_SYSTEM_PROMPT,
    '',
    'Current runtime state:',
    `- Date/time: ${extraContext?.todayIso ?? new Date().toISOString()} (tz: ${extraContext?.tz ?? 'UTC'}).`,
    `- Questions already asked in this thread: ${questionsAsked} of ${MAX_INTAKE_QUESTIONS}.`,
    '- Tools (get_context, list_mappings, gmail_summary) are not wired yet in P3. Do not claim you called them; use reasonable defaults and list any assumptions clearly.',
  ];

  if (remaining === 0) {
    lines.push(
      '- HARD RULE: You have reached the 5-question maximum. You MUST return kind="proposal" right now with your best editable plan and explicit assumptions. Do NOT ask another question.',
    );
  } else {
    lines.push(
      `- You may ask at most ${remaining} more question(s). If you already know outcome, deadline, rough effort, and destination, return kind="proposal" now.`,
    );
  }

  lines.push(
    '- When kind="question", include question.topic, a short question.hint, and 2–4 concise tappable question.chips when helpful.',
    '- When kind="proposal", put sheet_writes empty unless a sheet mapping is provided, and set default targets to ["tasks","calendar"] for subtasks >= 30 min and ["tasks"] otherwise.',
    '- EXCEPTION: If the user asks a direct informational question about an attached [File excerpt: ...], [Fetched webpage: ...], or [Gmail unread summaries], answer it directly and concisely using those facts with kind="ack" (or kind="smalltalk") instead of asking a clarifying question.',
  );

  return lines.join('\n');
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? Math.round(value) : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeSubtask(raw: unknown): IntakeSubtask | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!title) return null;

  const estRaw = clampInt(obj.est_raw_min, 5, 600, 30);
  const category =
    typeof obj.category === 'string' && obj.category.trim().length > 0
      ? obj.category.trim().toLowerCase()
      : 'study';
  const complexity = clampInt(obj.complexity, 1, 5, 3);
  const rawTargets = Array.isArray(obj.targets) ? obj.targets : [];
  const targets = rawTargets.filter(
    (t): t is IntakeTarget => typeof t === 'string' && VALID_TARGETS.has(t as IntakeTarget),
  );
  if (targets.length === 0) {
    targets.push('tasks');
    if (estRaw > 30) targets.push('calendar');
  }

  const subtask: IntakeSubtask = {
    title,
    est_raw_min: estRaw,
    category,
    complexity,
    targets,
  };
  if (typeof obj.due === 'string' && obj.due.trim().length > 0) {
    subtask.due = obj.due.trim();
  }
  return subtask;
}

function sanitizeProposal(raw: unknown, fallbackTitle: string): IntakeProposal {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const title =
    typeof obj.title === 'string' && obj.title.trim().length > 0
      ? obj.title.trim()
      : fallbackTitle;

  const subtasksRaw = Array.isArray(obj.subtasks) ? obj.subtasks : [];
  const subtasks = subtasksRaw
    .map(sanitizeSubtask)
    .filter((item): item is IntakeSubtask => item !== null);

  if (subtasks.length === 0) {
    subtasks.push({
      title: fallbackTitle,
      est_raw_min: 45,
      category: 'study',
      complexity: 3,
      targets: ['tasks', 'calendar'],
    });
  }

  const blocksRaw = Array.isArray(obj.calendar_blocks) ? obj.calendar_blocks : [];
  const calendar_blocks: IntakeCalendarBlock[] = [];
  for (const b of blocksRaw) {
    if (!b || typeof b !== 'object') continue;
    const block = b as Record<string, unknown>;
    if (
      typeof block.title === 'string' &&
      block.title.trim() &&
      typeof block.start === 'string' &&
      typeof block.end === 'string'
    ) {
      calendar_blocks.push({
        title: block.title.trim(),
        start: block.start.trim(),
        end: block.end.trim(),
      });
    }
  }

  const sheetRaw = Array.isArray(obj.sheet_writes) ? obj.sheet_writes : [];
  const sheet_writes: IntakeSheetWrite[] = [];
  for (const w of sheetRaw) {
    if (!w || typeof w !== 'object') continue;
    const write = w as Record<string, unknown>;
    if (typeof write.mapping_id === 'string' && write.row && typeof write.row === 'object') {
      const row: Record<string, string> = {};
      for (const [k, v] of Object.entries(write.row as Record<string, unknown>)) {
        row[k] = String(v ?? '');
      }
      sheet_writes.push({ mapping_id: write.mapping_id, row });
    }
  }

  const assumptions = Array.isArray(obj.assumptions)
    ? obj.assumptions.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
    : undefined;

  return {
    title,
    subtasks,
    calendar_blocks,
    sheet_writes,
    ...(assumptions && assumptions.length > 0 ? { assumptions } : {}),
    questions_remaining: 0,
  };
}

export function normalizeIntakeTurn(
  rawText: string,
  questionsAsked: number,
  userMessageFallback = 'Draft plan',
): IntakeTurn {
  let parsed: Record<string, unknown> | null = null;
  const trimmed = rawText.trim();

  try {
    const candidate = JSON.parse(trimmed);
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      parsed = candidate as Record<string, unknown>;
    }
  } catch {
    // Strip markdown code fences if a model wrapped JSON anyway.
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        const candidate = JSON.parse(fenced[1].trim());
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          parsed = candidate as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    }
  }

  if (!parsed) {
    if (questionsAsked >= MAX_INTAKE_QUESTIONS) {
      return {
        kind: 'proposal',
        text: 'Reached the five-question limit. Here is a draft plan to adjust before confirming.',
        proposal: sanitizeProposal(
          {
            title: userMessageFallback.slice(0, 80),
            assumptions: ['Model returned plain text; review durations and deadlines before confirming.'],
          },
          userMessageFallback.slice(0, 80),
        ),
      };
    }
    return {
      kind: 'smalltalk',
      text: trimmed || 'Tell me what you want to plan, and by when.',
    };
  }

  let kind: IntakeTurn['kind'] =
    parsed.kind === 'question' ||
    parsed.kind === 'proposal' ||
    parsed.kind === 'ack' ||
    parsed.kind === 'smalltalk'
      ? parsed.kind
      : 'smalltalk';

  const text =
    typeof parsed.text === 'string' && parsed.text.trim().length > 0
      ? parsed.text.trim()
      : 'Review the details below.';

  // Hard cap enforcement: never emit a 6th question.
  if (questionsAsked >= MAX_INTAKE_QUESTIONS && kind === 'question') {
    const fallbackTitle = userMessageFallback.slice(0, 80) || 'Planned work';
    const proposal = sanitizeProposal(parsed.proposal, fallbackTitle);
    const existingAssumptions = proposal.assumptions ?? [];
    proposal.assumptions = [
      ...existingAssumptions,
      'Five-question cap reached. Review and edit the estimates, deadlines, and destinations before confirming.',
    ];
    return {
      kind: 'proposal',
      text: 'Reached the five-question limit. Here is a draft plan with my best assumptions.',
      proposal,
    };
  }

  if (kind === 'question') {
    const qRaw =
      parsed.question && typeof parsed.question === 'object'
        ? (parsed.question as Record<string, unknown>)
        : {};
    const topic: QuestionTopic =
      typeof qRaw.topic === 'string' && VALID_TOPICS.has(qRaw.topic as QuestionTopic)
        ? (qRaw.topic as QuestionTopic)
        : 'context';
    const hint =
      typeof qRaw.hint === 'string' && qRaw.hint.trim().length > 0
        ? qRaw.hint.trim()
        : 'Short concrete answer helps me estimate.';
    const chips = Array.isArray(qRaw.chips)
      ? qRaw.chips
          .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          .slice(0, 5)
      : undefined;

    return {
      kind: 'question',
      text,
      question: {
        topic,
        hint,
        ...(chips && chips.length > 0 ? { chips } : {}),
      },
    };
  }

  if (kind === 'proposal') {
    return {
      kind: 'proposal',
      text,
      proposal: sanitizeProposal(parsed.proposal, userMessageFallback.slice(0, 80) || 'Draft plan'),
    };
  }

  return { kind, text };
}
