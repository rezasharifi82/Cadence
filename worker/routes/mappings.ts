import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { extractSpreadsheetId, getSpreadsheetMeta, previewSheetRows } from '../google/apis';
import { GoogleReauthError } from '../google/oauth';
import { importTasksFromSheet, syncGoogleTasks } from '../google/sync';

export const mappingRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const VALID_KINDS = new Set(['sheet', 'tasklist', 'calendar', 'docs']);

function formatMapping(row: Record<string, unknown>) {
  let columnMap: Record<string, string> | null = null;
  if (typeof row.column_map === 'string' && row.column_map) {
    try {
      columnMap = JSON.parse(row.column_map) as Record<string, string>;
    } catch {
      columnMap = null;
    }
  }
  return {
    id: row.id,
    connection_id: row.connection_id,
    kind: row.kind,
    external_id: row.external_id,
    display_name: row.display_name,
    purpose: row.purpose,
    column_map: columnMap,
    is_default: Number(row.is_default) === 1,
    created_at: row.created_at,
  };
}

mappingRoutes.get('/api/mappings', requireAuth, async (c) => {
  const res = await c.env.DB.prepare(
    'SELECT * FROM mappings ORDER BY is_default DESC, kind ASC, created_at ASC',
  ).all<Record<string, unknown>>();
  return ok(c, (res.results ?? []).map(formatMapping));
});

mappingRoutes.post('/api/mappings/preview-sheet', requireAuth, async (c) => {
  let body: { connection_id?: unknown; spreadsheet_url_or_id?: unknown; tab_name?: unknown };
  try {
    body = (await c.req.json()) as {
      connection_id?: unknown;
      spreadsheet_url_or_id?: unknown;
      tab_name?: unknown;
    };
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const connectionId = typeof body.connection_id === 'string' ? body.connection_id.trim() : '';
  const rawInput =
    typeof body.spreadsheet_url_or_id === 'string' ? body.spreadsheet_url_or_id.trim() : '';
  const tabName = typeof body.tab_name === 'string' ? body.tab_name.trim() : undefined;

  const spreadsheetId = extractSpreadsheetId(rawInput);
  if (!connectionId || !spreadsheetId) {
    return err(c, 'Valid connection and Google Sheets URL or ID are required', 400);
  }

  try {
    const meta = await getSpreadsheetMeta(c.env, connectionId, spreadsheetId);
    const preview = await previewSheetRows(c.env, connectionId, spreadsheetId, tabName, 5);
    return ok(c, {
      spreadsheetId,
      title: meta.title,
      tabs: meta.tabs,
      activeTab: preview.activeTab,
      rows: preview.rows,
    });
  } catch (e) {
    if (e instanceof GoogleReauthError) return err(c, e.message, 401);
    return err(c, e instanceof Error ? e.message : 'Sheet preview failed', 502);
  }
});

mappingRoutes.post('/api/mappings', requireAuth, async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const connectionId = typeof body.connection_id === 'string' ? body.connection_id.trim() : '';
  const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
  const externalIdRaw = typeof body.external_id === 'string' ? body.external_id.trim() : '';
  const externalId =
    kind === 'sheet' ? extractSpreadsheetId(externalIdRaw) ?? externalIdRaw : externalIdRaw;
  const displayName = typeof body.display_name === 'string' ? body.display_name.trim() : '';
  const purpose = typeof body.purpose === 'string' ? body.purpose.trim() : '';
  const isDefault = Boolean(body.is_default);

  if (!connectionId || !VALID_KINDS.has(kind) || !externalId || !displayName || !purpose) {
    return err(c, 'connection_id, kind, external_id, display_name, and purpose are required', 400);
  }

  const conn = await c.env.DB.prepare('SELECT id FROM connections WHERE id = ?')
    .bind(connectionId)
    .first();
  if (!conn) return err(c, 'Referenced connection not found', 404);

  const columnMap =
    body.column_map && typeof body.column_map === 'object' ? JSON.stringify(body.column_map) : null;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const statements: D1PreparedStatement[] = [];
  if (isDefault) {
    statements.push(
      c.env.DB.prepare('UPDATE mappings SET is_default = 0 WHERE kind = ?').bind(kind),
    );
  }
  statements.push(
    c.env.DB.prepare(
      `INSERT INTO mappings (id, connection_id, kind, external_id, display_name, purpose, column_map, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, connectionId, kind, externalId, displayName.slice(0, 120), purpose.slice(0, 40), columnMap, isDefault ? 1 : 0, now),
  );

  await c.env.DB.batch(statements);

  const row = await c.env.DB.prepare('SELECT * FROM mappings WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
  return ok(c, formatMapping(row!), 201);
});

mappingRoutes.patch('/api/mappings/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT * FROM mappings WHERE id = ?')
    .bind(id)
    .first<{ id: string; kind: string; display_name: string; purpose: string; column_map: string | null; is_default: number }>();
  if (!existing) return err(c, 'Mapping not found', 404);

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const displayName =
    typeof body.display_name === 'string' && body.display_name.trim()
      ? body.display_name.trim().slice(0, 120)
      : existing.display_name;
  const purpose =
    typeof body.purpose === 'string' && body.purpose.trim()
      ? body.purpose.trim().slice(0, 40)
      : existing.purpose;
  const columnMap =
    body.column_map !== undefined
      ? body.column_map && typeof body.column_map === 'object'
        ? JSON.stringify(body.column_map)
        : null
      : existing.column_map;
  const isDefault =
    body.is_default !== undefined ? (body.is_default ? 1 : 0) : existing.is_default;

  const statements: D1PreparedStatement[] = [];
  if (isDefault === 1) {
    statements.push(
      c.env.DB.prepare('UPDATE mappings SET is_default = 0 WHERE kind = ?').bind(existing.kind),
    );
  }
  statements.push(
    c.env.DB.prepare(
      'UPDATE mappings SET display_name = ?, purpose = ?, column_map = ?, is_default = ? WHERE id = ?',
    ).bind(displayName, purpose, columnMap, isDefault, id),
  );
  await c.env.DB.batch(statements);

  const row = await c.env.DB.prepare('SELECT * FROM mappings WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
  return ok(c, formatMapping(row!));
});

mappingRoutes.delete('/api/mappings/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare('DELETE FROM mappings WHERE id = ?').bind(id).run();
  return ok(c, { deleted: true, id });
});

mappingRoutes.post('/api/mappings/:id/preview', requireAuth, async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT id, connection_id, kind, external_id, column_map FROM mappings WHERE id = ?',
  )
    .bind(id)
    .first<{ id: string; connection_id: string; kind: string; external_id: string; column_map: string | null }>();

  if (!row || row.kind !== 'sheet') {
    return err(c, 'Sheet mapping not found', 404);
  }

  let tabName: string | undefined;
  if (row.column_map) {
    try {
      const parsed = JSON.parse(row.column_map) as { _tab?: unknown };
      if (typeof parsed._tab === 'string') tabName = parsed._tab;
    } catch {
      tabName = undefined;
    }
  }

  try {
    const preview = await previewSheetRows(c.env, row.connection_id, row.external_id, tabName, 5);
    return ok(c, preview);
  } catch (e) {
    if (e instanceof GoogleReauthError) return err(c, e.message, 401);
    return err(c, e instanceof Error ? e.message : 'Preview failed', 502);
  }
});

mappingRoutes.post('/api/mappings/:id/import', requireAuth, async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('SELECT id, connection_id, kind FROM mappings WHERE id = ?')
    .bind(id)
    .first<{ id: string; connection_id: string; kind: string }>();

  if (!row) {
    return err(c, 'Mapping not found', 404);
  }

  try {
    if (row.kind === 'sheet') {
      const res = await importTasksFromSheet(c.env, row.id);
      return ok(c, { kind: 'sheet', ...res });
    }
    if (row.kind === 'tasklist') {
      const res = await syncGoogleTasks(c.env, row.connection_id, row.id);
      return ok(c, { kind: 'tasklist', ...res });
    }
    return err(c, `Import is only supported for sheet and tasklist mappings (got "${row.kind}").`, 400);
  } catch (e) {
    if (e instanceof GoogleReauthError) return err(c, e.message, 401);
    return err(c, e instanceof Error ? e.message : 'Import failed', 502);
  }
});
