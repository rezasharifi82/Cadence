import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';
import { deleteCalendarEvent, insertCalendarEvent } from '../google/apis';
import { GoogleReauthError } from '../google/oauth';
import { loadMappingsWithStatus } from '../google/executor';
import { fetchLiveCalendarEvents, invalidateCalendarCache } from '../google/sync';

export const calendarRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

calendarRoutes.get('/api/calendar/events', requireAuth, async (c) => {
  const days = Number.parseInt(c.req.query('days') ?? '7', 10) || 7;
  const fresh = c.req.query('fresh') === '1' || c.req.query('fresh') === 'true';
  const result = await fetchLiveCalendarEvents(c.env, days, fresh);
  return ok(c, result);
});

calendarRoutes.post('/api/calendar/events', requireAuth, async (c) => {
  let body: {
    title?: unknown;
    start?: unknown;
    end?: unknown;
    description?: unknown;
    connection_id?: unknown;
    calendar_id?: unknown;
  };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return err(c, 'Invalid JSON body', 400);
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const start = typeof body.start === 'string' ? body.start.trim() : '';
  const end = typeof body.end === 'string' ? body.end.trim() : '';
  if (!title || !start || !end) {
    return err(c, 'title, start, and end are required', 400);
  }

  let connectionId = typeof body.connection_id === 'string' && body.connection_id.trim() ? body.connection_id.trim() : '';
  let calendarId = typeof body.calendar_id === 'string' && body.calendar_id.trim() ? body.calendar_id.trim() : '';

  if (!connectionId || !calendarId) {
    const mappings = await loadMappingsWithStatus(c.env.DB);
    const calMap =
      mappings.find((m) => m.kind === 'calendar' && m.conn_status === 'active' && m.is_default === 1) ??
      mappings.find((m) => m.kind === 'calendar' && m.conn_status === 'active');
    if (calMap) {
      connectionId = calMap.connection_id;
      calendarId = calMap.external_id;
    } else {
      const conn = await c.env.DB.prepare(
        "SELECT id FROM connections WHERE kind = 'google_oauth' AND status = 'active' LIMIT 1",
      ).first<{ id: string }>();
      if (!conn) {
        return err(c, 'No active Google account connected.', 400);
      }
      connectionId = conn.id;
      calendarId = 'primary';
    }
  }

  try {
    const created = await insertCalendarEvent(c.env, connectionId, calendarId, {
      title,
      start,
      end,
      description: typeof body.description === 'string' ? body.description.trim() : undefined,
    });
    await invalidateCalendarCache(c.env);
    return ok(c, { ...created, connectionId, calendarId }, 201);
  } catch (e) {
    if (e instanceof GoogleReauthError) return err(c, e.message, 401);
    return err(c, e instanceof Error ? e.message : 'Failed to create calendar event', 502);
  }
});

calendarRoutes.delete('/api/calendar/events/:eventId', requireAuth, async (c) => {
  const eventId = c.req.param('eventId');
  const connectionId = c.req.query('connection_id')?.trim();
  const calendarId = c.req.query('calendar_id')?.trim() || 'primary';

  if (!connectionId) {
    return err(c, 'connection_id query parameter is required', 400);
  }

  try {
    await deleteCalendarEvent(c.env, connectionId, calendarId, eventId);
    await invalidateCalendarCache(c.env);
    return ok(c, { deleted: true, eventId });
  } catch (e) {
    if (e instanceof GoogleReauthError) return err(c, e.message, 401);
    return err(c, e instanceof Error ? e.message : 'Failed to delete calendar event', 502);
  }
});
