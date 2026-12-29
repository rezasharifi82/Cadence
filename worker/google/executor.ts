import type { Env } from '../types';
import type { IntakeProposal } from '../gemini/intake';
import {
  GLOBAL_SCOPE,
  makeScopeKey,
  normalizeCategory,
  predictCalibrated,
  type EstimationStatRow,
} from '../lib/estimator';
import {
  appendSheetRow,
  buildSheetRowValues,
  insertCalendarEvent,
  insertGoogleTask,
} from './apis';
import { GoogleReauthError } from './oauth';

export interface MappingRow {
  id: string;
  connection_id: string;
  kind: 'sheet' | 'tasklist' | 'calendar' | 'docs';
  external_id: string;
  display_name: string;
  purpose: string;
  column_map: string | null;
  is_default: number;
  conn_status?: string;
}

export interface ExternalRef {
  kind: 'gtask' | 'event' | 'sheet_row';
  conn: string;
  list?: string;
  id: string;
  link?: string;
}

export interface ExecutorDeps {
  insertGoogleTask: typeof insertGoogleTask;
  insertCalendarEvent: typeof insertCalendarEvent;
  appendSheetRow: typeof appendSheetRow;
}

export interface ExecutionResult {
  tasksCreated: Array<{ id: string; title: string; estCalMin: number; refs: ExternalRef[] }>;
  googleWrites: Array<{ kind: 'gtask' | 'event' | 'sheet_row'; title: string; link?: string; detail?: string }>;
  failures: Array<{ target: string; error: string; needsReauth: boolean }>;
}

const defaultDeps: ExecutorDeps = {
  insertGoogleTask,
  insertCalendarEvent,
  appendSheetRow,
};

function parseColumnMap(raw: string | null): { tab?: string; columns: Record<string, string> } {
  if (!raw) return { columns: {} };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const tab = typeof parsed._tab === 'string' ? parsed._tab : undefined;
    const columns: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k !== '_tab' && typeof v === 'string') columns[k] = v;
    }
    return { tab, columns };
  } catch {
    return { columns: {} };
  }
}

export async function loadMappingsWithStatus(db: D1Database): Promise<MappingRow[]> {
  const res = await db
    .prepare(
      `SELECT m.id, m.connection_id, m.kind, m.external_id, m.display_name, m.purpose,
              m.column_map, m.is_default, c.status AS conn_status
       FROM mappings m
       INNER JOIN connections c ON c.id = m.connection_id
       ORDER BY m.is_default DESC, m.created_at ASC`,
    )
    .all<MappingRow>();
  return res.results ?? [];
}

function pickDefault(mappings: MappingRow[], kind: MappingRow['kind']): MappingRow | null {
  const ofKind = mappings.filter((m) => m.kind === kind);
  return ofKind.find((m) => m.is_default === 1) ?? ofKind[0] ?? null;
}

export function formatMappingsSummary(mappings: MappingRow[]): string {
  if (mappings.length === 0) {
    return 'Connected mappings: NONE yet. If the user wants Google Tasks, Calendar, or Sheets writes, note clearly that they can connect one in Settings → Mappings.';
  }
  const lines = mappings.map((m) => {
    const flag = m.is_default ? ' [default]' : '';
    const state = m.conn_status && m.conn_status !== 'active' ? ` (${m.conn_status})` : '';
    return `- id=${m.id} kind=${m.kind} purpose=${m.purpose} name="${m.display_name}"${flag}${state}`;
  });
  return `Available real destinations (use these mapping_id values for sheet_writes; do not invent IDs):\n${lines.join('\n')}`;
}

export async function executeConfirmedProposal(
  env: Env,
  proposal: IntakeProposal,
  deps: ExecutorDeps = defaultDeps,
): Promise<ExecutionResult> {
  const mappings = await loadMappingsWithStatus(env.DB);
  const defaultTaskList = pickDefault(mappings, 'tasklist');
  const defaultCalendar = pickDefault(mappings, 'calendar');
  const defaultSheet = pickDefault(mappings, 'sheet');

  const statsRes = await env.DB.prepare(
    'SELECT scope, n, mu_log_ratio, var_log_ratio FROM estimation_stats',
  ).all<EstimationStatRow>();
  const statsMap = new Map<string, EstimationStatRow>();
  for (const s of statsRes.results ?? []) statsMap.set(s.scope, s);
  const globalStat = statsMap.get(GLOBAL_SCOPE) ?? null;

  const tasksCreated: ExecutionResult['tasksCreated'] = [];
  const googleWrites: ExecutionResult['googleWrites'] = [];
  const failures: ExecutionResult['failures'] = [];
  const explicitSheetWrites = Array.isArray(proposal.sheet_writes) ? proposal.sheet_writes : [];
  const now = new Date().toISOString();

  for (const sub of proposal.subtasks) {
    const taskId = crypto.randomUUID();
    const category = normalizeCategory(sub.category);
    const complexity = Math.max(1, Math.min(5, Math.round(sub.complexity || 3)));
    const estRaw = Math.max(1, Math.round(sub.est_raw_min || 30));
    const scopeKey = makeScopeKey(category, complexity);
    const pred = predictCalibrated(estRaw, statsMap.get(scopeKey) ?? null, globalStat, category, complexity);
    const refs: ExternalRef[] = [];

    if (sub.targets.includes('tasks')) {
      if (!defaultTaskList) {
        failures.push({
          target: `Google Tasks (${sub.title})`,
          error: 'No Google Task list mapped — add one in Settings.',
          needsReauth: false,
        });
      } else {
        try {
          const created = await deps.insertGoogleTask(
            env,
            defaultTaskList.connection_id,
            defaultTaskList.external_id,
            {
              title: sub.title,
              notes: `Planned via Cadence · ~${pred.estCalMin} min calibrated (${category}, z${complexity})`,
              due: sub.due,
            },
          );
          refs.push({
            kind: 'gtask',
            conn: defaultTaskList.connection_id,
            list: defaultTaskList.external_id,
            id: created.id,
            link: created.link,
          });
          googleWrites.push({
            kind: 'gtask',
            title: sub.title,
            link: created.link,
            detail: defaultTaskList.display_name,
          });
        } catch (e) {
          const needsReauth = e instanceof GoogleReauthError;
          failures.push({
            target: `Google Tasks (${sub.title})`,
            error: e instanceof Error ? e.message : 'Google Tasks write failed.',
            needsReauth,
          });
        }
      }
    }

    if (sub.targets.includes('sheet') && explicitSheetWrites.length === 0) {
      if (!defaultSheet) {
        failures.push({
          target: `Google Sheets (${sub.title})`,
          error: 'No Google Sheet mapped — add one in Settings.',
          needsReauth: false,
        });
      } else {
        try {
          const { tab, columns } = parseColumnMap(defaultSheet.column_map);
          const rowValues = buildSheetRowValues(columns, {
            title: sub.title,
            due: sub.due ?? '',
            status: 'open',
            category,
            notes: `~${pred.estCalMin} min`,
          });
          const res = await deps.appendSheetRow(
            env,
            defaultSheet.connection_id,
            defaultSheet.external_id,
            tab,
            rowValues,
          );
          refs.push({
            kind: 'sheet_row',
            conn: defaultSheet.connection_id,
            list: defaultSheet.external_id,
            id: res.updatedRange ?? 'appended',
          });
          googleWrites.push({
            kind: 'sheet_row',
            title: sub.title,
            detail: res.updatedRange ?? defaultSheet.display_name,
          });
        } catch (e) {
          const needsReauth = e instanceof GoogleReauthError;
          failures.push({
            target: `Google Sheets (${sub.title})`,
            error: e instanceof Error ? e.message : 'Google Sheets write failed.',
            needsReauth,
          });
        }
      }
    }

    await env.DB.prepare(
      `INSERT INTO tasks (
        id, title, notes, category, complexity, status, priority,
        est_raw_min, est_cal_min, due_at, scheduled_at, external_refs,
        created_via, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, 'open', 3, ?, ?, ?, NULL, ?, 'chat', ?, ?, NULL)`,
    )
      .bind(
        taskId,
        sub.title.slice(0, 200),
        `From plan: ${proposal.title}`,
        category,
        complexity,
        estRaw,
        pred.estCalMin,
        sub.due ?? null,
        refs.length > 0 ? JSON.stringify(refs) : null,
        now,
        now,
      )
      .run();

    tasksCreated.push({ id: taskId, title: sub.title, estCalMin: pred.estCalMin, refs });
  }

  for (const block of proposal.calendar_blocks ?? []) {
    if (!defaultCalendar) {
      failures.push({
        target: `Calendar (${block.title})`,
        error: 'No Google Calendar mapped — add one in Settings.',
        needsReauth: false,
      });
      continue;
    }
    try {
      const event = await deps.insertCalendarEvent(
        env,
        defaultCalendar.connection_id,
        defaultCalendar.external_id,
        {
          title: block.title,
          start: block.start,
          end: block.end,
          description: `Planned by Cadence: ${proposal.title}`,
        },
      );
      googleWrites.push({
        kind: 'event',
        title: block.title,
        link: event.htmlLink,
        detail: defaultCalendar.display_name,
      });
    } catch (e) {
      const needsReauth = e instanceof GoogleReauthError;
      failures.push({
        target: `Calendar (${block.title})`,
        error: e instanceof Error ? e.message : 'Calendar write failed.',
        needsReauth,
      });
    }
  }

  for (const sw of explicitSheetWrites) {
    const targetSheet = mappings.find((m) => m.kind === 'sheet' && m.id === sw.mapping_id) ?? defaultSheet;
    if (!targetSheet) {
      failures.push({
        target: `Google Sheets (${sw.mapping_id})`,
        error: 'Sheet mapping not found — connect a sheet in Settings.',
        needsReauth: false,
      });
      continue;
    }
    try {
      const { tab, columns } = parseColumnMap(targetSheet.column_map);
      const rowValues = buildSheetRowValues(columns, sw.row);
      const res = await deps.appendSheetRow(
        env,
        targetSheet.connection_id,
        targetSheet.external_id,
        tab,
        rowValues,
      );
      googleWrites.push({
        kind: 'sheet_row',
        title: sw.row.title ?? targetSheet.display_name,
        detail: res.updatedRange ?? targetSheet.display_name,
      });
    } catch (e) {
      const needsReauth = e instanceof GoogleReauthError;
      failures.push({
        target: `Google Sheets (${targetSheet.display_name})`,
        error: e instanceof Error ? e.message : 'Google Sheets write failed.',
        needsReauth,
      });
    }
  }

  return { tasksCreated, googleWrites, failures };
}
