import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { ok } from '../lib/response';
import {
  buildAccuracyInsights,
  COLD_START_MIN_N,
  GLOBAL_SCOPE,
  type EstimationStatRow,
} from '../lib/estimator';

export const accuracyRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

interface CompletedSampleRow {
  id: string;
  title: string;
  category: string | null;
  complexity: number | null;
  est_raw_min: number;
  actual_min: number;
  completed_at: string;
}

accuracyRoutes.get('/api/accuracy', requireAuth, async (c) => {
  const statsRes = await c.env.DB.prepare(
    'SELECT scope, n, mu_log_ratio, var_log_ratio, updated_at FROM estimation_stats ORDER BY n DESC, scope ASC',
  ).all<EstimationStatRow>();

  const stats = statsRes.results ?? [];
  const globalRow = stats.find((s) => s.scope === GLOBAL_SCOPE) ?? null;

  const scopes = stats
    .filter((s) => s.scope !== GLOBAL_SCOPE)
    .map((s) => {
      const factor = Math.exp(s.mu_log_ratio);
      const sigma = Math.sqrt(Math.max(0.01, s.var_log_ratio));
      const lowFactor = Math.exp(s.mu_log_ratio - sigma);
      const highFactor = Math.exp(s.mu_log_ratio + sigma);
      return {
        scope: s.scope,
        n: s.n,
        muLogRatio: Number(s.mu_log_ratio.toFixed(4)),
        varLogRatio: Number(s.var_log_ratio.toFixed(4)),
        factor: Number(factor.toFixed(3)),
        lowFactor: Number(lowFactor.toFixed(3)),
        highFactor: Number(highFactor.toFixed(3)),
        coldStart: s.n < COLD_START_MIN_N,
        updatedAt: s.updated_at ?? null,
      };
    });

  const trendRes = await c.env.DB.prepare(
    `SELECT
       t.id,
       t.title,
       t.category,
       t.complexity,
       t.est_raw_min,
       SUM(te.minutes) AS actual_min,
       t.completed_at
     FROM tasks t
     INNER JOIN time_entries te ON te.task_id = t.id AND te.ended_at IS NOT NULL AND te.minutes > 0
     WHERE t.status = 'done' AND t.est_raw_min > 0 AND t.completed_at IS NOT NULL
     GROUP BY t.id
     ORDER BY t.completed_at DESC
     LIMIT 14`,
  ).all<CompletedSampleRow>();

  const trend = (trendRes.results ?? []).reverse().map((row) => {
    const x = Math.log(Math.max(1, row.actual_min) / Math.max(1, row.est_raw_min));
    const errorFactor = Math.exp(Math.abs(x));
    return {
      taskId: row.id,
      title: row.title,
      category: row.category ?? 'general',
      complexity: row.complexity ?? 3,
      estRawMin: row.est_raw_min,
      actualMin: row.actual_min,
      logError: Number(x.toFixed(4)),
      reward: Number((-Math.abs(x)).toFixed(4)),
      errorFactor: Number(errorFactor.toFixed(3)),
      completedAt: row.completed_at,
    };
  });

  const rollingMae =
    trend.length > 0
      ? Number(
          Math.exp(
            trend.reduce((sum, p) => sum + Math.abs(p.logError), 0) / trend.length,
          ).toFixed(3),
        )
      : null;

  return ok(c, {
    goalErrorFactor: 1.2,
    rollingErrorFactor: rollingMae,
    totalSamples: globalRow?.n ?? 0,
    global: globalRow
      ? {
          n: globalRow.n,
          muLogRatio: Number(globalRow.mu_log_ratio.toFixed(4)),
          factor: Number(Math.exp(globalRow.mu_log_ratio).toFixed(3)),
        }
      : { n: 0, muLogRatio: 0, factor: 1 },
    scopes,
    trend,
    insights: buildAccuracyInsights(stats),
  });
});
