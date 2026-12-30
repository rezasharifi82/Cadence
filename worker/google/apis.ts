import type { Env } from '../types';
import { googleFetch } from './oauth';

export interface GoogleTaskList {
  id: string;
  title: string;
}

export interface GoogleCalendarSummary {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string;
}

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  htmlLink?: string;
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (urlMatch) return urlMatch[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;
  return null;
}

export function columnLetterToIndex(letter: string): number {
  const clean = letter.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(clean)) return -1;
  let index = 0;
  for (let i = 0; i < clean.length; i++) {
    index = index * 26 + (clean.charCodeAt(i) - 64);
  }
  return index - 1;
}

export function buildSheetRowValues(
  columnMap: Record<string, string>,
  rowObj: Record<string, string>,
): string[] {
  let maxCol = -1;
  const placements: Array<{ idx: number; value: string }> = [];

  for (const [field, letter] of Object.entries(columnMap)) {
    const idx = columnLetterToIndex(letter);
    if (idx < 0) continue;
    if (idx > maxCol) maxCol = idx;
    const val = rowObj[field] ?? '';
    placements.push({ idx, value: String(val) });
  }

  if (maxCol < 0) return Object.values(rowObj).map(String);
  const out = new Array<string>(maxCol + 1).fill('');
  for (const p of placements) {
    out[p.idx] = p.value;
  }
  return out;
}

export async function listTaskLists(env: Env, connectionId: string): Promise<GoogleTaskList[]> {
  const res = await googleFetch(env, connectionId, 'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=50');
  const json = (await res.json().catch(() => ({}))) as {
    items?: Array<{ id?: string; title?: string }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Tasks list failed (${res.status}).`);
  }
  return (json.items ?? [])
    .filter((i): i is { id: string; title: string } => typeof i.id === 'string' && typeof i.title === 'string');
}

export async function insertGoogleTask(
  env: Env,
  connectionId: string,
  taskListId: string,
  task: { title: string; notes?: string; due?: string },
): Promise<{ id: string; link?: string }> {
  const body: Record<string, unknown> = { title: task.title };
  if (task.notes) body.notes = task.notes;
  if (task.due) {
    const d = new Date(task.due);
    if (!Number.isNaN(d.getTime())) body.due = d.toISOString();
  }
  const res = await googleFetch(
    env,
    connectionId,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks`,
    { method: 'POST', body: JSON.stringify(body) },
  );
  const json = (await res.json().catch(() => ({}))) as {
    id?: string;
    selfLink?: string;
    webViewLink?: string;
    error?: { message?: string };
  };
  if (!res.ok || !json.id) {
    throw new Error(json.error?.message ?? `Google Tasks insert failed (${res.status}).`);
  }
  return { id: json.id, link: json.webViewLink ?? json.selfLink };
}

export async function completeGoogleTask(
  env: Env,
  connectionId: string,
  taskListId: string,
  googleTaskId: string,
): Promise<void> {
  const res = await googleFetch(
    env,
    connectionId,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(googleTaskId)}`,
    { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) },
  );
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(json.error?.message ?? `Google Tasks complete failed (${res.status}).`);
  }
}

export async function listCalendars(env: Env, connectionId: string): Promise<GoogleCalendarSummary[]> {
  const res = await googleFetch(
    env,
    connectionId,
    'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=50',
  );
  const json = (await res.json().catch(() => ({}))) as {
    items?: Array<{ id?: string; summary?: string; primary?: boolean; timeZone?: string }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Calendar list failed (${res.status}).`);
  }
  return (json.items ?? [])
    .filter((i): i is GoogleCalendarSummary => typeof i.id === 'string' && typeof i.summary === 'string');
}

export async function listCalendarEvents(
  env: Env,
  connectionId: string,
  calendarId: string,
  timeMinIso: string,
  timeMaxIso: string,
  maxResults = 30,
): Promise<GoogleCalendarEvent[]> {
  const params = new URLSearchParams({
    timeMin: timeMinIso,
    timeMax: timeMaxIso,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(maxResults),
  });
  const res = await googleFetch(
    env,
    connectionId,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
  );
  const json = (await res.json().catch(() => ({}))) as {
    items?: Array<{
      id?: string;
      summary?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Calendar events fetch failed (${res.status}).`);
  }
  return (json.items ?? [])
    .filter((e) => e.id && (e.start?.dateTime || e.start?.date))
    .map((e) => ({
      id: e.id!,
      summary: e.summary ?? 'Untitled event',
      start: (e.start?.dateTime ?? e.start?.date)!,
      end: (e.end?.dateTime ?? e.end?.date ?? e.start?.dateTime ?? e.start?.date)!,
      htmlLink: e.htmlLink,
    }));
}

export async function insertCalendarEvent(
  env: Env,
  connectionId: string,
  calendarId: string,
  event: { title: string; start: string; end: string; description?: string },
): Promise<{ id: string; htmlLink?: string }> {
  const startDate = new Date(event.start);
  const endDate = new Date(event.end);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw new Error(`Invalid event start/end time for "${event.title}".`);
  }
  const body = {
    summary: event.title,
    description: event.description,
    start: { dateTime: startDate.toISOString() },
    end: { dateTime: endDate.toISOString() },
    reminders: { useDefault: true },
  };
  const res = await googleFetch(
    env,
    connectionId,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: 'POST', body: JSON.stringify(body) },
  );
  const json = (await res.json().catch(() => ({}))) as {
    id?: string;
    htmlLink?: string;
    error?: { message?: string };
  };
  if (!res.ok || !json.id) {
    throw new Error(json.error?.message ?? `Calendar insert failed (${res.status}).`);
  }
  return { id: json.id, htmlLink: json.htmlLink };
}

export async function getSpreadsheetMeta(
  env: Env,
  connectionId: string,
  spreadsheetId: string,
): Promise<{ title: string; tabs: string[] }> {
  const res = await googleFetch(
    env,
    connectionId,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties.title`,
  );
  const json = (await res.json().catch(() => ({}))) as {
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Sheets metadata failed (${res.status}).`);
  }
  const tabs = (json.sheets ?? [])
    .map((s) => s.properties?.title)
    .filter((t): t is string => typeof t === 'string' && t.length > 0);
  return { title: json.properties?.title ?? 'Untitled spreadsheet', tabs };
}

export async function previewSheetRows(
  env: Env,
  connectionId: string,
  spreadsheetId: string,
  tabName?: string,
  limit = 5,
): Promise<{ activeTab: string; rows: string[][] }> {
  const meta = await getSpreadsheetMeta(env, connectionId, spreadsheetId);
  const activeTab = tabName && meta.tabs.includes(tabName) ? tabName : meta.tabs[0] ?? 'Sheet1';
  const range = `${activeTab}!A1:Z${Math.max(1, Math.min(20, limit))}`;
  const res = await googleFetch(
    env,
    connectionId,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
  );
  const json = (await res.json().catch(() => ({}))) as {
    values?: string[][];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Sheets preview failed (${res.status}).`);
  }
  return { activeTab, rows: json.values ?? [] };
}

export async function appendSheetRow(
  env: Env,
  connectionId: string,
  spreadsheetId: string,
  tabName: string | undefined,
  values: string[],
): Promise<{ updatedRange?: string }> {
  const range = tabName ? `${tabName}!A:Z` : 'A:Z';
  const res = await googleFetch(
    env,
    connectionId,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED`,
    { method: 'POST', body: JSON.stringify({ values: [values] }) },
  );
  const json = (await res.json().catch(() => ({}))) as {
    updates?: { updatedRange?: string };
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Sheets append failed (${res.status}).`);
  }
  return { updatedRange: json.updates?.updatedRange };
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  due?: string;
  status: string;
  updated?: string;
  webViewLink?: string;
}

export interface GoogleDriveSheetSummary {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export async function listGoogleTasks(
  env: Env,
  connectionId: string,
  taskListId: string,
  maxResults = 100,
): Promise<GoogleTaskItem[]> {
  const params = new URLSearchParams({
    showCompleted: 'false',
    showHidden: 'false',
    maxResults: String(Math.max(1, Math.min(100, maxResults))),
  });
  const res = await googleFetch(
    env,
    connectionId,
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks?${params.toString()}`,
  );
  const json = (await res.json().catch(() => ({}))) as {
    items?: Array<{
      id?: string;
      title?: string;
      notes?: string;
      due?: string;
      status?: string;
      updated?: string;
      webViewLink?: string;
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Google Tasks fetch failed (${res.status}).`);
  }
  return (json.items ?? [])
    .filter((t): t is GoogleTaskItem => typeof t.id === 'string' && typeof t.title === 'string' && t.title.trim().length > 0)
    .map((t) => ({
      id: t.id,
      title: t.title.trim(),
      notes: t.notes,
      due: t.due,
      status: t.status ?? 'needsAction',
      updated: t.updated,
      webViewLink: t.webViewLink,
    }));
}

export async function deleteCalendarEvent(
  env: Env,
  connectionId: string,
  calendarId: string,
  eventId: string,
): Promise<void> {
  const res = await googleFetch(
    env,
    connectionId,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: 'DELETE' },
  );
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(json.error?.message ?? `Calendar delete failed (${res.status}).`);
  }
}

export async function listRecentSpreadsheets(
  env: Env,
  connectionId: string,
  maxResults = 20,
): Promise<GoogleDriveSheetSummary[]> {
  // Uses existing non-restricted drive.file scope — returns spreadsheets created or opened with this app.
  const params = new URLSearchParams({
    q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
    fields: 'files(id,name,modifiedTime,webViewLink)',
    orderBy: 'modifiedTime desc',
    pageSize: String(Math.max(1, Math.min(50, maxResults))),
  });
  try {
    const res = await googleFetch(
      env,
      connectionId,
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    );
    if (!res.ok) return [];
    const json = (await res.json().catch(() => ({}))) as {
      files?: Array<{ id?: string; name?: string; modifiedTime?: string; webViewLink?: string }>;
    };
    return (json.files ?? [])
      .filter((f): f is { id: string; name: string; modifiedTime?: string; webViewLink?: string } =>
        typeof f.id === 'string' && typeof f.name === 'string',
      );
  } catch {
    return [];
  }
}

export async function readSheetRows(
  env: Env,
  connectionId: string,
  spreadsheetId: string,
  tabName?: string,
  maxRows = 100,
): Promise<{ activeTab: string; rows: string[][] }> {
  const meta = await getSpreadsheetMeta(env, connectionId, spreadsheetId);
  const activeTab = tabName && meta.tabs.includes(tabName) ? tabName : meta.tabs[0] ?? 'Sheet1';
  const range = `${activeTab}!A1:Z${Math.max(1, Math.min(500, maxRows))}`;
  const res = await googleFetch(
    env,
    connectionId,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
  );
  const json = (await res.json().catch(() => ({}))) as {
    values?: string[][];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Sheets read failed (${res.status}).`);
  }
  return { activeTab, rows: json.values ?? [] };
}

export async function readGoogleDocText(
  env: Env,
  connectionId: string,
  docId: string,
  maxBytes = 16_000,
): Promise<{ title: string; text: string }> {
  const res = await googleFetch(
    env,
    connectionId,
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}`,
  );
  const json = (await res.json().catch(() => ({}))) as {
    title?: string;
    body?: {
      content?: Array<{
        paragraph?: { elements?: Array<{ textRun?: { content?: string } }> };
      }>;
    };
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message ?? `Docs read failed (${res.status}).`);
  }
  const chunks: string[] = [];
  for (const el of json.body?.content ?? []) {
    for (const part of el.paragraph?.elements ?? []) {
      if (part.textRun?.content) chunks.push(part.textRun.content);
    }
  }
  return {
    title: json.title ?? 'Untitled doc',
    text: chunks.join('').slice(0, maxBytes),
  };
}
