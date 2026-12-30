import { describe, expect, it, vi } from 'vitest';
import { buildSheetRowValues, extractSpreadsheetId } from '../worker/google/apis';
import { executeConfirmedProposal } from '../worker/google/executor';
import { generatePkcePair, GOOGLE_OAUTH_SCOPES, GoogleReauthError } from '../worker/google/oauth';
import type { Env } from '../worker/types';

describe('Google OAuth & Sheets helpers', () => {
  it('never requests restricted Gmail or Drive metadata OAuth scopes', () => {
    expect(GOOGLE_OAUTH_SCOPES.some((s) => s.includes('gmail'))).toBe(false);
    expect(GOOGLE_OAUTH_SCOPES.some((s) => s.includes('drive.metadata'))).toBe(false);
  });

  it('generates valid base64url PKCE pairs', async () => {
    const { codeVerifier, codeChallenge } = await generatePkcePair();
    expect(codeVerifier.length).toBeGreaterThanOrEqual(40);
    expect(codeChallenge.length).toBeGreaterThanOrEqual(40);
    expect(codeVerifier).not.toMatch(/[+/=]/);
    expect(codeChallenge).not.toMatch(/[+/=]/);
  });

  it('extracts spreadsheet IDs from URLs and bare IDs', () => {
    expect(
      extractSpreadsheetId('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit#gid=0'),
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz');
    expect(extractSpreadsheetId('1AbCdEfGhIjKlMnOpQrStUvWxYz')).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz');
    expect(extractSpreadsheetId('not-a-sheet')).toBeNull();
  });

  it('maps sparse column letters into ordered sheet rows', () => {
    const values = buildSheetRowValues(
      { title: 'A', due: 'C', status: 'E' },
      { title: 'DB Exam', due: '2027-01-10', status: 'open' },
    );
    expect(values).toEqual(['DB Exam', '', '2027-01-10', '', 'open']);
  });
});

describe('executeConfirmedProposal per-item error isolation', () => {
  it('persists Google Tasks ref even when Calendar throws GoogleReauthError', async () => {
    const insertedTasks: Array<{ title: string; refs: string | null }> = [];
    const mockEnv = {
      DB: {
        prepare(sql: string) {
          return {
            async all() {
              if (sql.includes('FROM mappings')) {
                return {
                  results: [
                    {
                      id: 'm-list',
                      connection_id: 'c-1',
                      kind: 'tasklist',
                      external_id: 'list-1',
                      display_name: 'Study Tasks',
                      purpose: 'tasks',
                      column_map: null,
                      is_default: 1,
                      conn_status: 'active',
                    },
                    {
                      id: 'm-cal',
                      connection_id: 'c-1',
                      kind: 'calendar',
                      external_id: 'primary',
                      display_name: 'Main Calendar',
                      purpose: 'schedule',
                      column_map: null,
                      is_default: 1,
                      conn_status: 'active',
                    },
                  ],
                };
              }
              return { results: [] };
            },
            bind(...args: unknown[]) {
              return {
                async run() {
                  if (sql.includes('INSERT INTO tasks')) {
                    insertedTasks.push({ title: String(args[1]), refs: args[8] as string | null });
                  }
                  return { success: true };
                },
              };
            },
          };
        },
      },
    } as unknown as Env;

    const result = await executeConfirmedProposal(
      mockEnv,
      {
        title: 'DB Exam',
        subtasks: [
          {
            title: 'Rewrite ch.4',
            est_raw_min: 45,
            category: 'study',
            complexity: 3,
            targets: ['tasks', 'calendar'],
          },
        ],
        calendar_blocks: [
          {
            title: 'Study: DB ch.4',
            start: '2027-01-03T10:00:00Z',
            end: '2027-01-03T10:45:00Z',
          },
        ],
        sheet_writes: [],
        questions_remaining: 0,
      },
      {
        insertGoogleTask: vi.fn(async () => ({ id: 'gt-123', link: 'https://tasks.google.com/gt-123' })),
        insertCalendarEvent: vi.fn(async () => {
          throw new GoogleReauthError('c-1', 'Token revoked');
        }),
        appendSheetRow: vi.fn(async () => ({ updatedRange: 'Sheet1!A2:E2' })),
      },
    );

    expect(result.tasksCreated).toHaveLength(1);
    expect(result.tasksCreated[0].refs).toEqual([
      {
        kind: 'gtask',
        conn: 'c-1',
        list: 'list-1',
        id: 'gt-123',
        link: 'https://tasks.google.com/gt-123',
      },
    ]);
    expect(result.googleWrites).toHaveLength(1);
    expect(result.failures).toEqual([
      {
        target: 'Calendar (Study: DB ch.4)',
        error: 'Token revoked',
        needsReauth: true,
      },
    ]);
    expect(insertedTasks[0].refs).toContain('gt-123');
  });
});
