import type { Env } from '../types';
import {
  columnLetterToIndex,
  listCalendarEvents,
  listCalendars,
  listGoogleTasks,
  listTaskLists,
  readSheetRows,
  type GoogleCalendarEvent,
} from './apis';
import { loadMappingsWithStatus } from './executor';
import { makeScopeKey, predictCalibrated, type EstimationStatRow } from '../lib/estimator';

export interface LiveCalendarEvent extends GoogleCalendarEvent {
  connectionId: string;
  calendarId: string;
  calendarName: string;
}

export interface AutoMapResult {
  createdMappings: number;
  taskListsFound: number;
  calendarsFound: number;
}

export interface SyncTasksResult {
  imported: number;
  skipped: number;
  mappedCreated: number;
  errors: string[];
}

export interface SheetImportResult {
  imported: number;
  skipped: number;
  activeTab: string;
}

async function loadExistingExternalRefIds(db: D1Database, kind: string): Promise<Set<string>> {
  const rows = await db
    .prepare('SELECT external_refs FROM tasks WHERE external_refs IS NOT NULL')
    .all<{ external_refs: string }>();
  const ids = new Set<string>();
  for (const r of rows.results ?? []) {
    try {
      const refs = JSON.parse(r.external_refs) as Array<{ kind?: string; id?: string; rowKey?: string }>;
      if (!Array.isArray(refs)) continue;
      for (const ref of refs) {
        if (ref.kind === kind) {
          if (typeof ref.id === 'string') ids.add(ref.id);
          if (typeof ref.rowKey === 'string') ids.add(ref.rowKey);
        }
      }
    } catch {
      // Ignore malformed ref JSON
    }
  }
  return ids;
}

async function loadEstimationStats(db: D1Database): Promise<Map<string, EstimationStatRow>> {
  const res = await db
    .prepare('SELECT scope, n, mu_log_ratio, var_log_ratio FROM estimation_stats')
    .all<EstimationStatRow>();
  const map = new Map<string, EstimationStatRow>();
  for (const row of res.results ?? []) map.set(row.scope, row);
  return map;
}

export async function autoDiscoverAndMapConnection(env: Env, connectionId: string): Promise<AutoMapResult> {
  const existing = await env.DB.prepare(
    'SELECT kind, external_id, is_default FROM mappings WHERE connection_id = ?',
  )
    .bind(connectionId)
    .all<{ kind: string; external_id: string; is_default: number }>();

  const mappedTaskLists = new Set<string>();
  const mappedCalendars = new Set<string>();
  let hasDefaultList = false;
  let hasDefaultCal = false;

  for (const row of existing.results ?? []) {
    if (row.kind === 'tasklist') {
      mappedTaskLists.add(row.external_id);
      if (row.is_default === 1) hasDefaultList = true;
    } else if (row.kind === 'calendar') {
      mappedCalendars.add(row.external_id);
      if (row.is_default === 1) hasDefaultCal = true;
    }
  }

  const [taskLists, calendars] = await Promise.all([
    listTaskLists(env, connectionId).catch(() => []),
    listCalendars(env, connectionId).catch(() => []),
  ]);

  let createdMappings = 0;
  const now = new Date().toISOString();

  // Map primary/first task list if none mapped yet
  if (taskLists.length > 0 && mappedTaskLists.size === 0) {
    const first = taskLists[0];
    await env.DB.prepare(
      `INSERT INTO mappings (id, connection_id, kind, external_id, display_name, purpose, column_map, is_default, created_at)
       VALUES (?, ?, 'tasklist', ?, ?, 'tasks', NULL, ?, ?)`,
    )
      .bind(crypto.randomUUID(), connectionId, first.id, first.title, hasDefaultList ? 0 : 1, now)
      .run();
    createdMappings += 1;
  }

  // Map primary calendar (or first calendar) if none mapped yet
  if (calendars.length > 0 && mappedCalendars.size === 0) {
    const primary = calendars.find((c) => c.primary) ?? calendars[0];
    await env.DB.prepare(
      `INSERT INTO mappings (id, connection_id, kind, external_id, display_name, purpose, column_map, is_default, created_at)
       VALUES (?, ?, 'calendar', ?, ?, 'schedule', NULL, ?, ?)`,
    )
      .bind(crypto.randomUUID(), connectionId, primary.id, primary.summary, hasDefaultCal ? 0 : 1, now)
      .run();
    createdMappings += 1;
  }

  return {
    createdMappings,
    taskListsFound: taskLists.length,
    calendarsFound: calendars.length,
  };
}

export async function syncGoogleTasks(
  env: Env,
  connectionId?: string,
  specificMappingId?: string,
): Promise<SyncTasksResult> {
  const result: SyncTasksResult = { imported: 0, skipped: 0, mappedCreated: 0, errors: [] };

  // Ensure active google_oauth connections have default mappings
  const connRows = connectionId
    ? await env.DB.prepare(
        "SELECT id FROM connections WHERE id = ? AND kind = 'google_oauth' AND status = 'active'",
      )
        .bind(connectionId)
        .all<{ id: string }>()
    : await env.DB.prepare("SELECT id FROM connections WHERE kind = 'google_oauth' AND status = 'active'").all<{
        id: string;
      }>();

  for (const conn of connRows.results ?? []) {
    try {
      const auto = await autoDiscoverAndMapConnection(env, conn.id);
      result.mappedCreated += auto.createdMappings;
    } catch (e) {
      result.errors.push(`Auto-map failed (${conn.id.slice(0, 6)}): ${e instanceof Error ? e.message : 'error'}`);
    }
  }

  const allMappings = await loadMappingsWithStatus(env.DB);
  const taskMappings = allMappings.filter((m) => {
    if (m.kind !== 'tasklist' || m.conn_status !== 'active') return false;
    if (specificMappingId && m.id !== specificMappingId) return false;
    if (connectionId && m.connection_id !== connectionId) return false;
    return true;
  });

  if (taskMappings.length === 0) {
    return result;
  }

  const existingIds = await loadExistingExternalRefIds(env.DB, 'gtask');
  const statsMap = await loadEstimationStats(env.DB);
  const globalStat = statsMap.get('category:*:z*');

  for (const m of taskMappings) {
    try {
      const items = await listGoogleTasks(env, m.connection_id, m.external_id, 100);
      for (const item of items) {
        if (existingIds.has(item.id)) {
          result.skipped += 1;
          continue;
        }
        const category = 'general';
        const complexity = 3;
        const rawMin = 30;
        const scope = makeScopeKey(category, complexity);
        const estCal = predictCalibrated(rawMin, statsMap.get(scope), globalStat, category, complexity).estCalMin;
        const now = new Date().toISOString();
        const refs = JSON.stringify([
          {
            kind: 'gtask',
            conn: m.connection_id,
            list: m.external_id,
            id: item.id,
            link: item.webViewLink,
          },
        ]);
        await env.DB.prepare(
          `INSERT INTO tasks (
            id, title, notes, category, complexity, status, priority,
            est_raw_min, est_cal_min, due_at, scheduled_at, external_refs,
            created_via, created_at, updated_at, completed_at
          ) VALUES (?, ?, ?, ?, ?, 'open', 3, ?, ?, ?, NULL, ?, 'import', ?, ?, NULL)`,
        )
          .bind(
            crypto.randomUUID(),
            item.title.slice(0, 200),
            item.notes ?? null,
            category,
            complexity,
            rawMin,
            estCal,
            item.due ?? null,
            refs,
            now,
            now,
          )
          .run();
        existingIds.add(item.id);
        result.imported += 1;
      }
    } catch (e) {
      result.errors.push(`${m.display_name}: ${e instanceof Error ? e.message : 'sync error'}`);
    }
  }

  return result;
}

export async function importTasksFromSheet(env: Env, mappingId: string): Promise<SheetImportResult> {
  const mapping = await env.DB.prepare(
    'SELECT id, connection_id, kind, external_id, column_map FROM mappings WHERE id = ?',
  )
    .bind(mappingId)
    .first<{ id: string; connection_id: string; kind: string; external_id: string; column_map: string | null }>();

  if (!mapping || mapping.kind !== 'sheet') {
    throw new Error('Sheet mapping not found.');
  }

  let colMap: Record<string, string> = {};
  if (mapping.column_map) {
    try {
      colMap = JSON.parse(mapping.column_map) as Record<string, string>;
    } catch {
      colMap = {};
    }
  }

  const tabName = typeof colMap._tab === 'string' ? colMap._tab : undefined;
  const { activeTab, rows } = await readSheetRows(env, mapping.connection_id, mapping.external_id, tabName, 100);
  if (rows.length <= 1) {
    return { imported: 0, skipped: 0, activeTab };
  }

  const titleIdx = colMap.title ? columnLetterToIndex(colMap.title) : 0;
  const dueIdx = colMap.due ? columnLetterToIndex(colMap.due) : -1;
  const statusIdx = colMap.status ? columnLetterToIndex(colMap.status) : -1;
  const notesIdx = colMap.notes ? columnLetterToIndex(colMap.notes) : -1;

  const existingKeys = await loadExistingExternalRefIds(env.DB, 'sheet_row');
  const statsMap = await loadEstimationStats(env.DB);
  const globalStat = statsMap.get('category:*:z*');

  let imported = 0;
  let skipped = 0;

  // Skip header row (index 0)
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const title = (titleIdx >= 0 ? row[titleIdx] : row[0] ?? '').trim();
    if (!title) {
      skipped += 1;
      continue;
    }

    const statusVal = statusIdx >= 0 ? (row[statusIdx] ?? '').trim().toLowerCase() : '';
    if (statusVal === 'done' || statusVal === 'completed' || statusVal === 'closed' || statusVal === 'dropped') {
      skipped += 1;
      continue;
    }

    const dueRaw = dueIdx >= 0 ? (row[dueIdx] ?? '').trim() : '';
    let dueAt: string | null = null;
    if (dueRaw) {
      const d = new Date(dueRaw);
      if (!Number.isNaN(d.getTime())) dueAt = d.toISOString();
    }
    const notes = notesIdx >= 0 ? (row[notesIdx] ?? '').trim() || null : null;

    const rowKey = `${mapping.external_id}:${activeTab}:${i + 1}:${title.toLowerCase().slice(0, 48)}`;
    if (existingKeys.has(rowKey)) {
      skipped += 1;
      continue;
    }

    const scope = makeScopeKey('general', 3);
    const estCal = predictCalibrated(30, statsMap.get(scope), globalStat, 'general', 3).estCalMin;
    const now = new Date().toISOString();
    const refs = JSON.stringify([
      {
        kind: 'sheet_row',
        conn: mapping.connection_id,
        sheet: mapping.external_id,
        tab: activeTab,
        row: i + 1,
        rowKey,
      },
    ]);

    await env.DB.prepare(
      `INSERT INTO tasks (
        id, title, notes, category, complexity, status, priority,
        est_raw_min, est_cal_min, due_at, scheduled_at, external_refs,
        created_via, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, 'general', 3, 'open', 3, 30, ?, ?, NULL, ?, 'import', ?, ?, NULL)`,
    )
      .bind(crypto.randomUUID(), title.slice(0, 200), notes, estCal, dueAt, refs, now, now)
      .run();

    existingKeys.add(rowKey);
    imported += 1;
  }

  return { imported, skipped, activeTab };
}

export async function invalidateCalendarCache(env: Env): Promise<void> {
  try {
    await Promise.all([
      env.KV.delete('cal_cache:1'),
      env.KV.delete('cal_cache:7'),
      env.KV.delete('cal_cache:14'),
    ]);
  } catch {
    // Non-fatal
  }
}

export async function fetchLiveCalendarEvents(
  env: Env,
  daysAhead = 7,
  skipCache = false,
): Promise<{ events: LiveCalendarEvent[]; calendarsChecked: number; errors: string[]; googleConnected: boolean }> {
  const safeDays = Math.max(1, Math.min(30, Math.round(daysAhead)));
  const cacheKey = `cal_cache:${safeDays}`;

  const activeGoogle = await env.DB.prepare(
    "SELECT id, label FROM connections WHERE kind = 'google_oauth' AND status = 'active'",
  ).all<{ id: string; label: string }>();
  const activeConns = activeGoogle.results ?? [];
  if (activeConns.length === 0) {
    return { events: [], calendarsChecked: 0, errors: [], googleConnected: false };
  }

  if (!skipCache && (safeDays === 1 || safeDays === 7 || safeDays === 14)) {
    try {
      const cached = await env.KV.get(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as { events: LiveCalendarEvent[]; calendarsChecked: number };
        return { ...parsed, errors: [], googleConnected: true };
      }
    } catch {
      // Cache miss
    }
  }

  const mappings = await loadMappingsWithStatus(env.DB);
  let targets = mappings
    .filter((m) => m.kind === 'calendar' && m.conn_status === 'active')
    .map((m) => ({
      connectionId: m.connection_id,
      calendarId: m.external_id,
      calendarName: m.display_name,
    }));

  // Fallback to 'primary' calendar for active Google connections without explicit mapping yet.
  if (targets.length === 0) {
    targets = activeConns.map((c) => ({
      connectionId: c.id,
      calendarId: 'primary',
      calendarName: c.label || 'Primary Calendar',
    }));
  }

  const now = new Date();
  const timeMin = new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString();
  const timeMax = new Date(now.getTime() + safeDays * 24 * 60 * 60 * 1000).toISOString();

  const events: LiveCalendarEvent[] = [];
  const errors: string[] = [];

  for (const target of targets.slice(0, 5)) {
    try {
      const list = await listCalendarEvents(
        env,
        target.connectionId,
        target.calendarId,
        timeMin,
        timeMax,
        50,
      );
      for (const e of list) {
        events.push({
          ...e,
          connectionId: target.connectionId,
          calendarId: target.calendarId,
          calendarName: target.calendarName,
        });
      }
    } catch (err) {
      errors.push(`${target.calendarName}: ${err instanceof Error ? err.message : 'fetch error'}`);
    }
  }

  events.sort((a, b) => a.start.localeCompare(b.start));

  if ((safeDays === 1 || safeDays === 7 || safeDays === 14) && errors.length === 0) {
    try {
      await env.KV.put(cacheKey, JSON.stringify({ events, calendarsChecked: targets.length }), {
        expirationTtl: 120,
      });
    } catch {
      // Non-fatal
    }
  }

  return { events, calendarsChecked: targets.length, errors, googleConnected: true };
}
