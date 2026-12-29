export const GLOBAL_SCOPE = 'category:*:z*';
export const EWMA_ALPHA = 0.35;
export const DEFAULT_VARIANCE = 0.25;
export const COLD_START_MIN_N = 3;

export interface EstimationStatRow {
  scope: string;
  n: number;
  mu_log_ratio: number;
  var_log_ratio: number;
  updated_at?: string | null;
}

export interface CalibratedPrediction {
  scope: string;
  estRawMin: number;
  estCalMin: number;
  lowMin: number;
  highMin: number;
  factor: number;
  sigma: number;
  source: 'scope' | 'global' | 'none';
  coldStart: boolean;
  n: number;
}

export interface EwmaUpdateResult {
  next: EstimationStatRow;
  x: number;
  reward: number;
  errorFactor: number;
}

export function complexityBucket(complexity: number | null | undefined): 2 | 3 | 4 {
  const c = typeof complexity === 'number' && Number.isFinite(complexity) ? Math.round(complexity) : 3;
  if (c <= 2) return 2;
  if (c === 3) return 3;
  return 4;
}

export function normalizeCategory(category: string | null | undefined): string {
  const raw = typeof category === 'string' ? category.trim().toLowerCase() : '';
  const cleaned = raw.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'general';
}

export function makeScopeKey(category: string | null | undefined, complexity: number | null | undefined): string {
  return `category:${normalizeCategory(category)}:z${complexityBucket(complexity)}`;
}

export function predictCalibrated(
  estRawMin: number,
  scopeStat: EstimationStatRow | null | undefined,
  globalStat: EstimationStatRow | null | undefined,
  category?: string | null,
  complexity?: number | null,
): CalibratedPrediction {
  const safeRaw = Math.max(1, Math.round(estRawMin));
  const scope = scopeStat?.scope ?? makeScopeKey(category, complexity);

  let mu = 0;
  let variance = DEFAULT_VARIANCE;
  let source: CalibratedPrediction['source'] = 'none';
  let coldStart = true;
  let n = scopeStat?.n ?? 0;

  if (scopeStat && scopeStat.n >= COLD_START_MIN_N) {
    mu = scopeStat.mu_log_ratio;
    variance = scopeStat.var_log_ratio;
    source = 'scope';
    coldStart = false;
    n = scopeStat.n;
  } else if (globalStat && globalStat.n >= 1) {
    mu = globalStat.mu_log_ratio;
    variance = Math.max(globalStat.var_log_ratio, DEFAULT_VARIANCE);
    source = 'global';
    coldStart = true;
    n = scopeStat?.n ?? 0;
  }

  const factor = Math.exp(mu);
  const estCalMin = Math.max(1, Math.round(safeRaw * factor));
  const baseSigma = Math.sqrt(Math.max(0.01, variance));
  const sigma = coldStart ? Math.max(baseSigma, 0.5) : baseSigma;
  const lowMin = Math.max(1, Math.round(estCalMin * Math.exp(-sigma)));
  const highMin = Math.max(lowMin, Math.round(estCalMin * Math.exp(sigma)));

  return {
    scope,
    estRawMin: safeRaw,
    estCalMin,
    lowMin,
    highMin,
    factor: Number(factor.toFixed(3)),
    sigma: Number(sigma.toFixed(3)),
    source,
    coldStart,
    n,
  };
}

export function computeEwmaUpdate(
  current: EstimationStatRow | null | undefined,
  scope: string,
  actualMin: number,
  estRawMin: number,
  alpha = EWMA_ALPHA,
  nowIso = new Date().toISOString(),
): EwmaUpdateResult {
  const safeActual = Math.max(1, actualMin);
  const safeEst = Math.max(1, estRawMin);

  const prevN = current?.n ?? 0;
  const prevMu = current?.mu_log_ratio ?? 0;
  const prevVar = current?.var_log_ratio ?? DEFAULT_VARIANCE;

  const x = Math.log(safeActual / safeEst);
  const muNext = (1 - alpha) * prevMu + alpha * x;
  const varNext = (1 - alpha) * prevVar + alpha * Math.pow(x - muNext, 2);

  return {
    next: {
      scope,
      n: prevN + 1,
      mu_log_ratio: muNext,
      var_log_ratio: varNext,
      updated_at: nowIso,
    },
    x,
    reward: -Math.abs(x),
    errorFactor: Math.exp(Math.abs(x)),
  };
}

export function formatCalibrationSummary(stats: EstimationStatRow[]): string {
  const active = stats.filter((s) => s.n >= 1);
  if (active.length === 0) {
    return 'Calibration factors: cold start (no completed actuals yet; use raw estimates with a wide range).';
  }
  const lines = active
    .sort((a, b) => b.n - a.n)
    .slice(0, 8)
    .map((s) => {
      const factor = Math.exp(s.mu_log_ratio);
      const pct = Math.round((factor - 1) * 100);
      const dir = pct > 3 ? `${pct}% over` : pct < -3 ? `${Math.abs(pct)}% under` : 'on target';
      const label = s.scope === GLOBAL_SCOPE ? 'global' : s.scope.replace(/^category:/, '').replace(':z', '/z');
      return `- ${label} (n=${s.n}): ×${factor.toFixed(2)} (${dir})`;
    });
  return `Current calibration factors (MUST apply before stating estimates):\n${lines.join('\n')}`;
}

export function buildAccuracyInsights(stats: EstimationStatRow[]): string[] {
  const scoped = stats.filter((s) => s.scope !== GLOBAL_SCOPE && s.n >= 1);
  const global = stats.find((s) => s.scope === GLOBAL_SCOPE && s.n >= 1);
  const insights: string[] = [];

  for (const stat of scoped.sort((a, b) => b.n - a.n)) {
    const factor = Math.exp(stat.mu_log_ratio);
    const pct = Math.round((factor - 1) * 100);
    const label = stat.scope.replace(/^category:/, '').replace(':z', ' / complexity z');
    if (stat.n < COLD_START_MIN_N) {
      insights.push(
        `${label}: ${stat.n}/${COLD_START_MIN_N} samples logged — using global fallback with widened band.`,
      );
    } else if (pct >= 8) {
      insights.push(
        `Your estimates for ${label} run ${pct}% over (×${factor.toFixed(2)}) — corrected automatically.`,
      );
    } else if (pct <= -8) {
      insights.push(
        `Your estimates for ${label} finish ${Math.abs(pct)}% faster (×${factor.toFixed(2)}) — corrected automatically.`,
      );
    } else {
      insights.push(`${label} is calibrated near target (×${factor.toFixed(2)}, n=${stat.n}).`);
    }
  }

  if (insights.length === 0 && global) {
    const factor = Math.exp(global.mu_log_ratio);
    insights.push(
      `Global baseline uses ${global.n} completion${global.n === 1 ? '' : 's'} (×${factor.toFixed(2)}). Complete ${COLD_START_MIN_N} tasks in a category to unlock per-scope calibration.`,
    );
  }

  if (insights.length === 0) {
    insights.push(
      'No calibrated completions yet. Finish a task using the timer or enter actual minutes to start learning.',
    );
  }

  return insights;
}
