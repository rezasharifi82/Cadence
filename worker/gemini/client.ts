import type { Env } from '../types';

export type GeminiPurpose = 'chat' | 'brief' | 'wrap' | 'estimate' | 'weekly';

export interface DailyBudgetStatus {
  used: number;
  limit: number;
  remaining: number;
  pacificDayStartIso: string;
}

export interface GeminiContentPart {
  text?: string;
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiContentPart[];
}

export interface GeminiRequestOptions {
  db: D1Database;
  apiKey: string | undefined;
  purpose: GeminiPurpose;
  modelPrimary: string;
  modelLite: string;
  budgetRpd: number;
  systemInstruction?: string;
  contents: GeminiContent[];
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

export type GeminiCallResult =
  | {
      ok: true;
      text: string;
      model: string;
      downgraded: boolean;
      inputTokens: number | null;
      outputTokens: number | null;
      latencyMs: number;
      budget: DailyBudgetStatus;
    }
  | {
      ok: false;
      code: 'MISSING_KEY' | 'BUDGET_EXHAUSTED' | 'RATE_LIMITED' | 'API_ERROR';
      error: string;
      status?: number;
      budget?: DailyBudgetStatus;
    };

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_PRIMARY_RETRIES = 2;
const BASE_BACKOFF_MS = 350;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getPacificDayStartIso(now = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const day = Number(parts.find((p) => p.type === 'day')?.value);

  // Midnight Pacific is either 07:00 UTC (PDT) or 08:00 UTC (PST).
  // Refine offset via Intl.DateTimeFormat with the candidate UTC time.
  const guessUtc = Date.UTC(year, month - 1, day, 8, 0, 0);
  const tzNamePart = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    timeZoneName: 'shortOffset',
  })
    .formatToParts(new Date(guessUtc))
    .find((p) => p.type === 'timeZoneName')?.value;

  const match = tzNamePart?.match(/GMT([+-]\d{1,2})/);
  const offsetHours = match ? Number(match[1]) : -8;
  const startUtcMs = Date.UTC(year, month - 1, day, -offsetHours, 0, 0);
  return new Date(startUtcMs).toISOString();
}

export async function getDailyBudgetStatus(
  db: D1Database,
  budgetRpd: number,
  now = new Date(),
): Promise<DailyBudgetStatus> {
  const limit = Number.isFinite(budgetRpd) && budgetRpd > 0 ? Math.floor(budgetRpd) : 60;
  const pacificDayStartIso = getPacificDayStartIso(now);
  const row = await db
    .prepare('SELECT COUNT(*) AS cnt FROM agent_runs WHERE created_at >= ?')
    .bind(pacificDayStartIso)
    .first<{ cnt: number }>();
  const used = Number(row?.cnt ?? 0);
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    pacificDayStartIso,
  };
}

async function logAgentRun(
  db: D1Database,
  entry: {
    purpose: GeminiPurpose;
    model: string;
    inputTokens: number | null;
    outputTokens: number | null;
    ok: boolean;
    latencyMs: number;
  },
): Promise<void> {
  try {
    await db
      .prepare(
        'INSERT INTO agent_runs (id, purpose, model, input_tokens, output_tokens, ok, latency_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        crypto.randomUUID(),
        entry.purpose,
        entry.model,
        entry.inputTokens,
        entry.outputTokens,
        entry.ok ? 1 : 0,
        entry.latencyMs,
        new Date().toISOString(),
      )
      .run();
  } catch (e) {
    console.error('[cadence] failed to log agent_runs row:', e);
  }
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 503;
}

function extractText(payload: GeminiApiResponse): string {
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  return parts
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

export async function callGemini(options: GeminiRequestOptions): Promise<GeminiCallResult> {
  if (!options.apiKey || options.apiKey.trim().length === 0) {
    return {
      ok: false,
      code: 'MISSING_KEY',
      error: 'GEMINI_API_KEY is not configured on the Worker.',
    };
  }

  const budget = await getDailyBudgetStatus(options.db, options.budgetRpd);
  if (budget.used >= budget.limit) {
    return {
      ok: false,
      code: 'BUDGET_EXHAUSTED',
      error: 'Daily AI budget reached. Briefs remain queued for tomorrow.',
      budget,
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl = options.sleepImpl ?? defaultSleep;

  const body: Record<string, unknown> = {
    contents: options.contents,
  };
  if (options.systemInstruction) {
    body.systemInstruction = {
      parts: [{ text: options.systemInstruction }],
    };
  }
  const generationConfig: Record<string, unknown> = {};
  if (options.responseMimeType) generationConfig.responseMimeType = options.responseMimeType;
  if (options.responseSchema) generationConfig.responseSchema = options.responseSchema;
  if (typeof options.temperature === 'number') generationConfig.temperature = options.temperature;
  if (typeof options.maxOutputTokens === 'number') {
    generationConfig.maxOutputTokens = options.maxOutputTokens;
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }

  const bodyJson = JSON.stringify(body);
  const modelsToTry: Array<{ model: string; maxRetries: number; downgraded: boolean }> = [
    { model: options.modelPrimary, maxRetries: MAX_PRIMARY_RETRIES, downgraded: false },
  ];
  if (options.modelLite && options.modelLite !== options.modelPrimary) {
    modelsToTry.push({ model: options.modelLite, maxRetries: 0, downgraded: true });
  }

  let lastStatus = 0;
  let lastError = 'Gemini request failed.';
  let sawRateLimit = false;

  for (const target of modelsToTry) {
    for (let attempt = 0; attempt <= target.maxRetries; attempt++) {
      const started = Date.now();
      let res: Response;
      try {
        res = await fetchImpl(`${GEMINI_BASE_URL}/${encodeURIComponent(target.model)}:generateContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': options.apiKey.trim(),
          },
          body: bodyJson,
          signal: AbortSignal.timeout(25_000),
        });
      } catch (e) {
        const latencyMs = Date.now() - started;
        await logAgentRun(options.db, {
          purpose: options.purpose,
          model: target.model,
          inputTokens: null,
          outputTokens: null,
          ok: false,
          latencyMs,
        });
        lastError = e instanceof Error ? e.message : 'Network error calling Gemini.';
        if (attempt < target.maxRetries) {
          const jitter = Math.floor(Math.random() * 120);
          await sleepImpl(BASE_BACKOFF_MS * Math.pow(2, attempt) + jitter);
          continue;
        }
        return {
          ok: false,
          code: 'API_ERROR',
          error: lastError,
          budget: await getDailyBudgetStatus(options.db, options.budgetRpd),
        };
      }

      const latencyMs = Date.now() - started;
      const payload = (await res.json().catch(() => ({}))) as GeminiApiResponse;

      if (res.ok) {
        const text = extractText(payload);
        const inputTokens = payload.usageMetadata?.promptTokenCount ?? null;
        const outputTokens = payload.usageMetadata?.candidatesTokenCount ?? null;
        await logAgentRun(options.db, {
          purpose: options.purpose,
          model: target.model,
          inputTokens,
          outputTokens,
          ok: true,
          latencyMs,
        });
        const updatedBudget = await getDailyBudgetStatus(options.db, options.budgetRpd);
        return {
          ok: true,
          text,
          model: target.model,
          downgraded: target.downgraded,
          inputTokens,
          outputTokens,
          latencyMs,
          budget: updatedBudget,
        };
      }

      lastStatus = res.status;
      lastError = payload.error?.message ?? `Gemini returned HTTP ${res.status}.`;
      await logAgentRun(options.db, {
        purpose: options.purpose,
        model: target.model,
        inputTokens: payload.usageMetadata?.promptTokenCount ?? null,
        outputTokens: payload.usageMetadata?.candidatesTokenCount ?? null,
        ok: false,
        latencyMs,
      });

      if (isRetryableStatus(res.status)) {
        sawRateLimit = true;
        if (attempt < target.maxRetries) {
          const jitter = Math.floor(Math.random() * 150);
          await sleepImpl(BASE_BACKOFF_MS * Math.pow(2, attempt) + jitter);
          continue;
        }
        // Exhausted retries for this model; move to lite model if available.
        break;
      }

      // Non-retryable client/model error.
      return {
        ok: false,
        code: 'API_ERROR',
        status: res.status,
        error: lastError,
        budget: await getDailyBudgetStatus(options.db, options.budgetRpd),
      };
    }
  }

  return {
    ok: false,
    code: sawRateLimit ? 'RATE_LIMITED' : 'API_ERROR',
    status: lastStatus || undefined,
    error: sawRateLimit
      ? 'Gemini rate limit reached. Message queued — retry shortly.'
      : lastError,
    budget: await getDailyBudgetStatus(options.db, options.budgetRpd),
  };
}

export async function testGeminiModel(
  env: Env,
  model: string,
  budgetRpd: number,
): Promise<GeminiCallResult> {
  return callGemini({
    db: env.DB,
    apiKey: env.GEMINI_API_KEY,
    purpose: 'chat',
    modelPrimary: model,
    modelLite: model,
    budgetRpd,
    contents: [{ role: 'user', parts: [{ text: 'Reply with the single word: ready' }] }],
    maxOutputTokens: 16,
    temperature: 0,
  });
}
