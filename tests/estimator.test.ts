import { describe, expect, it } from 'vitest';
import {
  buildAccuracyInsights,
  complexityBucket,
  computeEwmaUpdate,
  EWMA_ALPHA,
  GLOBAL_SCOPE,
  makeScopeKey,
  predictCalibrated,
  type EstimationStatRow,
} from '../worker/lib/estimator';

describe('time-estimation engine (EWMA in log space)', () => {
  it('maps complexity into buckets 2, 3, and 4', () => {
    expect(complexityBucket(1)).toBe(2);
    expect(complexityBucket(2)).toBe(2);
    expect(complexityBucket(3)).toBe(3);
    expect(complexityBucket(4)).toBe(4);
    expect(complexityBucket(5)).toBe(4);
    expect(makeScopeKey(' Study ', 3)).toBe('category:study:z3');
    expect(makeScopeKey('', 5)).toBe('category:general:z4');
  });

  it('uses global fallback and widened band during cold start (n < 3)', () => {
    const scopeStat: EstimationStatRow = {
      scope: 'category:study:z3',
      n: 2,
      mu_log_ratio: 0.9,
      var_log_ratio: 0.05,
    };
    const globalStat: EstimationStatRow = {
      scope: GLOBAL_SCOPE,
      n: 4,
      mu_log_ratio: Math.log(1.2),
      var_log_ratio: 0.04,
    };

    const pred = predictCalibrated(30, scopeStat, globalStat);
    expect(pred.coldStart).toBe(true);
    expect(pred.source).toBe('global');
    expect(pred.estCalMin).toBe(36); // 30 * 1.2
    expect(pred.sigma).toBeGreaterThanOrEqual(0.5); // widened band
    expect(pred.lowMin).toBeLessThan(pred.estCalMin);
    expect(pred.highMin).toBeGreaterThan(pred.estCalMin);
  });

  it('applies exact single-step EWMA update with alpha = 0.35', () => {
    const res = computeEwmaUpdate(null, 'category:study:z3', 45, 30, EWMA_ALPHA);
    const expectedX = Math.log(45 / 30);
    const expectedMu = EWMA_ALPHA * expectedX;
    const expectedVar = (1 - EWMA_ALPHA) * 0.25 + EWMA_ALPHA * Math.pow(expectedX - expectedMu, 2);

    expect(res.next.n).toBe(1);
    expect(res.x).toBeCloseTo(expectedX, 6);
    expect(res.next.mu_log_ratio).toBeCloseTo(expectedMu, 6);
    expect(res.next.var_log_ratio).toBeCloseTo(expectedVar, 6);
    expect(res.reward).toBeCloseTo(-Math.abs(expectedX), 6);
    expect(res.errorFactor).toBeCloseTo(1.5, 6);
  });

  it('visibly adapts estimates upward after 5 under-estimated completions', () => {
    let scopeStat: EstimationStatRow | null = null;
    let globalStat: EstimationStatRow | null = null;

    for (let i = 0; i < 5; i++) {
      scopeStat = computeEwmaUpdate(scopeStat, 'category:study:z3', 45, 30).next;
      globalStat = computeEwmaUpdate(globalStat, GLOBAL_SCOPE, 45, 30).next;
    }

    expect(scopeStat?.n).toBe(5);
    const pred = predictCalibrated(30, scopeStat, globalStat);
    expect(pred.coldStart).toBe(false);
    expect(pred.source).toBe('scope');
    expect(pred.estCalMin).toBeGreaterThanOrEqual(42);
    expect(pred.factor).toBeGreaterThan(1.38);

    const insights = buildAccuracyInsights([scopeStat!, globalStat!]);
    expect(insights[0]).toMatch(/over/i);
    expect(insights[0]).toMatch(/corrected/i);
  });
});
