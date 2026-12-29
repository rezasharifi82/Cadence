import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

interface ScopeStat {
  scope: string;
  n: number;
  muLogRatio: number;
  varLogRatio: number;
  factor: number;
  lowFactor: number;
  highFactor: number;
  coldStart: boolean;
  updatedAt: string | null;
}

interface TrendPoint {
  taskId: string;
  title: string;
  category: string;
  complexity: number;
  estRawMin: number;
  actualMin: number;
  logError: number;
  reward: number;
  errorFactor: number;
  completedAt: string;
}

interface AccuracyData {
  goalErrorFactor: number;
  rollingErrorFactor: number | null;
  totalSamples: number;
  global: { n: number; muLogRatio: number; factor: number };
  scopes: ScopeStat[];
  trend: TrendPoint[];
  insights: string[];
}

function TrendChart({ points, goal }: { points: TrendPoint[]; goal: number }) {
  if (points.length === 0) {
    return (
      <p className="text-sm text-[var(--color-ink-muted)]">
        Complete tasks with estimates and actual minutes to populate the 14-point trend.
      </p>
    );
  }

  const width = 640;
  const height = 200;
  const padX = 36;
  const padY = 20;
  const maxVal = Math.max(2.0, goal + 0.4, ...points.map((p) => p.errorFactor));
  const minVal = 1.0;

  const toX = (i: number) =>
    points.length === 1 ? width / 2 : padX + (i / (points.length - 1)) * (width - padX * 2);
  const toY = (v: number) =>
    height - padY - ((v - minVal) / Math.max(0.1, maxVal - minVal)) * (height - padY * 2);

  const linePoints = points.map((p, i) => `${toX(i).toFixed(1)},${toY(p.errorFactor).toFixed(1)}`).join(' ');
  const goalY = toY(goal);

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-52 w-full"
        role="img"
        aria-label={`Error factor trend over the last ${points.length} completed tasks`}
      >
        {/* Goal line (1.2x) */}
        <line
          x1={padX}
          y1={goalY}
          x2={width - padX}
          y2={goalY}
          stroke="#E8B14E"
          strokeDasharray="4 4"
          strokeOpacity="0.65"
        />
        <text x={width - padX + 4} y={goalY + 4} fill="#E8B14E" fontSize="11">
          {goal.toFixed(1)}×
        </text>

        {/* Baseline 1.0x */}
        <line
          x1={padX}
          y1={toY(1.0)}
          x2={width - padX}
          y2={toY(1.0)}
          stroke="rgba(255,255,255,0.12)"
        />
        <text x={6} y={toY(1.0) + 4} fill="#A39E93" fontSize="11">
          1.0×
        </text>
        <text x={6} y={padY + 4} fill="#A39E93" fontSize="11">
          {maxVal.toFixed(1)}×
        </text>

        {points.length > 1 && (
          <polyline
            fill="none"
            stroke="#ECE7DA"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={linePoints}
          />
        )}

        {points.map((p, i) => (
          <circle
            key={p.taskId}
            cx={toX(i)}
            cy={toY(p.errorFactor)}
            r="4"
            fill={p.errorFactor <= goal ? '#E8B14E' : '#ECE7DA'}
          >
            <title>
              {`${p.title}: ${p.actualMin}m actual vs ${p.estRawMin}m raw (${p.errorFactor.toFixed(2)}×)`}
            </title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

export function AccuracyScreen() {
  const [data, setData] = useState<AccuracyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    const res = await apiFetch<AccuracyData>('/api/accuracy');
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  }

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <p className="text-sm text-[var(--color-ink-muted)]" role="status">
        Loading calibration stats…
      </p>
    );
  }

  if (!data) {
    return (
      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-6">
        <p className="text-sm text-[var(--color-danger)]">{error ?? 'Failed to load accuracy.'}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="tap-target mt-4 cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-sm font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
        >
          Retry
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1
          className="text-3xl leading-tight text-[var(--color-ink)] tracking-tight"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Accuracy
        </h1>
        <p className="mt-2 max-w-[60ch] text-sm text-[var(--color-ink-muted)]">
          EWMA calibration in log space (α = 0.35). Goal: typical error factor at or below{' '}
          <span className="tabular-nums text-[var(--color-ink)]">
            {data.goalErrorFactor.toFixed(1)}×
          </span>
          .
        </p>
      </div>

      <section
        aria-label="Summary metrics"
        className="grid gap-3 sm:grid-cols-3"
      >
        <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
          <p className="text-xs uppercase tracking-wider text-[var(--color-ink-muted)]">
            Typical error factor
          </p>
          <p className="tabular-nums mt-2 text-3xl text-[var(--color-ink)] tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
            {data.rollingErrorFactor !== null ? `${data.rollingErrorFactor.toFixed(2)}×` : '—'}
          </p>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
          <p className="text-xs uppercase tracking-wider text-[var(--color-ink-muted)]">
            Global multiplier
          </p>
          <p className="tabular-nums mt-2 text-3xl text-[var(--color-accent)] tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
            ×{data.global.factor.toFixed(2)}
          </p>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
          <p className="text-xs uppercase tracking-wider text-[var(--color-ink-muted)]">
            Completed samples
          </p>
          <p className="tabular-nums mt-2 text-3xl text-[var(--color-ink)] tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
            {data.totalSamples}
          </p>
        </div>
      </section>

      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
        <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
          Insights
        </h2>
        <ul className="mt-3 space-y-2 text-sm text-[var(--color-ink)]">
          {data.insights.map((line, i) => (
            <li key={i} className="max-w-[65ch]">
              {line}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
        <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
          14-point error factor trend
        </h2>
        <div className="mt-4">
          <TrendChart points={data.trend} goal={data.goalErrorFactor} />
        </div>
      </section>

      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-5">
        <h2 className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
          Calibration table
        </h2>
        {data.scopes.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--color-ink-muted)]">
            No category scopes recorded yet.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs uppercase tracking-wider text-[var(--color-ink-muted)]">
                  <th className="py-2 pr-4 font-normal">Scope</th>
                  <th className="py-2 pr-4 font-normal">Samples</th>
                  <th className="py-2 pr-4 font-normal">Factor</th>
                  <th className="py-2 pr-4 font-normal">±1σ band</th>
                  <th className="py-2 font-normal">State</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {data.scopes.map((s) => (
                  <tr key={s.scope} className="border-b border-[var(--color-border)] last:border-b-0">
                    <td className="py-3 pr-4 text-[var(--color-ink)]">
                      {s.scope.replace(/^category:/, '').replace(':z', ' / z')}
                    </td>
                    <td className="py-3 pr-4 text-[var(--color-ink-muted)]">{s.n}</td>
                    <td className="py-3 pr-4 text-[var(--color-accent)]">×{s.factor.toFixed(2)}</td>
                    <td className="py-3 pr-4 text-[var(--color-ink-muted)]">
                      {s.lowFactor.toFixed(2)}–{s.highFactor.toFixed(2)}×
                    </td>
                    <td className="py-3 text-xs text-[var(--color-ink-muted)]">
                      {s.coldStart ? 'Cold start' : 'Calibrated'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
