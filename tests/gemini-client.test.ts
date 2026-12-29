import { describe, expect, it, vi } from 'vitest';
import { callGemini } from '../worker/gemini/client';

function createMockDb(initialCount = 0) {
  const runs: Array<{ model: string; ok: number }> = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first<T>() {
              if (sql.includes('COUNT(*)')) {
                return { cnt: initialCount + runs.length } as T;
              }
              return null;
            },
            async run() {
              if (sql.includes('INSERT INTO agent_runs')) {
                runs.push({ model: String(args[2]), ok: Number(args[5]) });
              }
              return { success: true };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { db, runs };
}

function okResponse(text: string) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function rateLimitResponse() {
  return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
    status: 429,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('callGemini resilience & budget', () => {
  it('retries on 429 and succeeds on primary model', async () => {
    const { db, runs } = createMockDb(0);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(rateLimitResponse())
      .mockResolvedValueOnce(okResponse('{"kind":"ack","text":"ok"}'));
    const sleepImpl = vi.fn(async () => {});

    const result = await callGemini({
      db,
      apiKey: 'test-key',
      purpose: 'chat',
      modelPrimary: 'gemini-flash-latest',
      modelLite: 'gemini-flash-lite-latest',
      budgetRpd: 10,
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      fetchImpl,
      sleepImpl,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model).toBe('gemini-flash-latest');
      expect(result.downgraded).toBe(false);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleepImpl).toHaveBeenCalledTimes(1);
    expect(runs).toEqual([
      { model: 'gemini-flash-latest', ok: 0 },
      { model: 'gemini-flash-latest', ok: 1 },
    ]);
  });

  it('downgrades to lite model after persistent 429 on primary', async () => {
    const { db, runs } = createMockDb(0);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(rateLimitResponse())
      .mockResolvedValueOnce(rateLimitResponse())
      .mockResolvedValueOnce(rateLimitResponse())
      .mockResolvedValueOnce(okResponse('{"kind":"ack","text":"from lite"}'));
    const sleepImpl = vi.fn(async () => {});

    const result = await callGemini({
      db,
      apiKey: 'test-key',
      purpose: 'chat',
      modelPrimary: 'gemini-flash-latest',
      modelLite: 'gemini-flash-lite-latest',
      budgetRpd: 10,
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      fetchImpl,
      sleepImpl,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.model).toBe('gemini-flash-lite-latest');
      expect(result.downgraded).toBe(true);
      expect(result.text).toContain('from lite');
    }
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(runs.at(-1)).toEqual({ model: 'gemini-flash-lite-latest', ok: 1 });
  });

  it('returns RATE_LIMITED when both primary and lite return 429', async () => {
    const { db } = createMockDb(0);
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => rateLimitResponse());
    const sleepImpl = vi.fn(async () => {});

    const result = await callGemini({
      db,
      apiKey: 'test-key',
      purpose: 'chat',
      modelPrimary: 'gemini-flash-latest',
      modelLite: 'gemini-flash-lite-latest',
      budgetRpd: 10,
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      fetchImpl,
      sleepImpl,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('RATE_LIMITED');
    }
  });

  it('refuses to call fetch when daily budget is exhausted', async () => {
    const { db } = createMockDb(60);
    const fetchImpl = vi.fn<typeof fetch>();

    const result = await callGemini({
      db,
      apiKey: 'test-key',
      purpose: 'chat',
      modelPrimary: 'gemini-flash-latest',
      modelLite: 'gemini-flash-lite-latest',
      budgetRpd: 60,
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      fetchImpl,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('BUDGET_EXHAUSTED');
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
