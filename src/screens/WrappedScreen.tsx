import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import { usePrefersReducedMotion } from '../motion/useScrollScrub';

interface BriefScene {
  id: string;
  type: string;
  data: Record<string, unknown>;
}

interface WrapRecord {
  id: string;
  date: string;
  type: 'evening';
  content: {
    headline: string;
    scenes: BriefScene[];
    stats?: {
      date: string;
      completedCount: number;
      focusMinutes: number;
      minutesByCategory: Record<string, number>;
      accuracyPct: number | null;
      streakDays: number;
    };
  };
}

function drawShareCard(canvas: HTMLCanvasElement, wrap: WrapRecord) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = 1080;
  const h = 1350;
  canvas.width = w;
  canvas.height = h;

  ctx.fillStyle = '#0B0B0D';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 3;
  ctx.strokeRect(64, 64, w - 128, h - 128);

  ctx.fillStyle = '#E8B14E';
  ctx.font = '600 28px system-ui, sans-serif';
  ctx.fillText(`CADENCE · WRAPPED · ${wrap.date}`, 120, 170);

  ctx.fillStyle = '#ECE7DA';
  ctx.font = '400 68px Georgia, serif';
  const words = wrap.content.headline.split(' ');
  let line = '';
  let y = 300;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > w - 240) {
      ctx.fillText(line, 120, y);
      line = word;
      y += 84;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line, 120, y);

  const stats = wrap.content.stats ?? {
    date: wrap.date,
    completedCount: 0,
    focusMinutes: 0,
    minutesByCategory: {},
    accuracyPct: null,
    streakDays: 0,
  };

  const rows = [
    ['COMPLETED', `${stats.completedCount} tasks`],
    ['FOCUS TIME', `${stats.focusMinutes} min`],
    ['ACCURACY', stats.accuracyPct !== null ? `±${stats.accuracyPct}%` : '—'],
    ['STREAK', `${stats.streakDays} days`],
  ];

  let ry = 760;
  for (const [label, val] of rows) {
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(120, ry - 52);
    ctx.lineTo(w - 120, ry - 52);
    ctx.stroke();

    ctx.fillStyle = '#A39E93';
    ctx.font = '500 26px system-ui, sans-serif';
    ctx.fillText(label, 120, ry);

    ctx.fillStyle = '#ECE7DA';
    ctx.font = '400 54px Georgia, serif';
    ctx.fillText(val, 560, ry + 8);
    ry += 120;
  }
}

export default function WrappedScreen() {
  const [wraps, setWraps] = useState<WrapRecord[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reduced = usePrefersReducedMotion();

  async function loadWraps(preferDate?: string) {
    setLoading(true);
    setError(null);
    const res = await apiFetch<WrapRecord[]>('/api/briefs?type=evening&limit=14');
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setWraps(res.data);
    if (preferDate) {
      setSelectedDate(preferDate);
    } else if (res.data[0] && !selectedDate) {
      setSelectedDate(res.data[0].date);
    }
  }

  useEffect(() => {
    void loadWraps();
  }, []);

  const current = wraps.find((w) => w.date === selectedDate) ?? wraps[0] ?? null;
  const scenes = current?.content.scenes ?? [];

  useEffect(() => {
    if (!playing || reduced || scenes.length === 0) return;
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => {
        if (prev + 1 >= scenes.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 3200);
    return () => window.clearInterval(timer);
  }, [playing, reduced, scenes.length]);

  useEffect(() => {
    if (current && canvasRef.current) {
      drawShareCard(canvasRef.current, current);
    }
  }, [current, activeIdx]);

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    const res = await apiFetch<{ brief: WrapRecord }>('/api/briefs/generate?type=evening&force=1', {
      method: 'POST',
    });
    setGenerating(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setActiveIdx(0);
    await loadWraps(res.data.brief.date);
  }

  function handleDownloadPng() {
    if (!canvasRef.current || !current) return;
    drawShareCard(canvasRef.current, current);
    const link = document.createElement('a');
    link.download = `cadence-wrapped-${current.date}.png`;
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  }

  if (loading) {
    return (
      <p className="py-12 text-sm text-[var(--color-ink-muted)]" role="status">
        Loading Wrapped…
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="text-3xl leading-tight text-[var(--color-ink)] tracking-tight"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Wrapped
          </h1>
          <p className="mt-1 text-xs text-[var(--color-ink-muted)]">
            Act III nightly recap · scenes, stats, streaks, and shareable PNG card.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {wraps.length > 0 && (
            <select
              aria-label="Past wraps"
              value={current?.date ?? ''}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setActiveIdx(0);
                setPlaying(false);
              }}
              className="tabular-nums tap-target rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-1)] px-3 text-xs text-[var(--color-ink)]"
            >
              {wraps.map((w) => (
                <option key={w.id} value={w.date}>
                  {w.date}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerate()}
            className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-4 text-xs font-medium text-[var(--color-accent-ink)] disabled:opacity-60"
          >
            {generating ? 'Generating…' : current ? 'Regenerate wrap' : "Generate tonight's wrap"}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {error}
        </p>
      )}

      {!current ? (
        <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-8">
          <p className="text-sm text-[var(--color-ink-muted)]">
            No evening wraps generated yet. Click above to build your first nightly recap from D1
            task and timer history.
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {/* Scene scrubber & autoplay controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {scenes.map((scene, idx) => (
                <button
                  key={scene.id}
                  type="button"
                  aria-label={`Scene ${idx + 1}`}
                  aria-current={idx === activeIdx ? 'step' : undefined}
                  onClick={() => {
                    setActiveIdx(idx);
                    setPlaying(false);
                  }}
                  className={`min-h-[36px] min-w-[36px] cursor-pointer rounded-[var(--radius-md)] border px-2 text-xs uppercase transition-colors duration-[var(--dur-micro)] ${
                    idx === activeIdx
                      ? 'border-[var(--color-accent)] bg-[var(--color-surface-2)] text-[var(--color-accent)]'
                      : 'border-[var(--color-border)] text-[var(--color-ink-muted)] hover:border-[var(--color-border-strong)]'
                  }`}
                >
                  {scene.id}
                </button>
              ))}
            </div>

            {!reduced && (
              <button
                type="button"
                onClick={() => {
                  if (activeIdx + 1 >= scenes.length) setActiveIdx(0);
                  setPlaying((p) => !p);
                }}
                className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] px-4 text-xs text-[var(--color-ink)]"
              >
                {playing ? 'Pause' : 'Play film'}
              </button>
            )}
          </div>

          {/* Active Wrapped scene card */}
          {scenes[activeIdx] && (
            <section className="flex min-h-[420px] flex-col justify-center rounded-[var(--radius-xl)] border border-[var(--color-border-strong)] bg-[var(--color-surface-1)] p-8 sm:p-12">
              {scenes[activeIdx].type === 'hero' && (
                <div>
                  <p className="text-xs uppercase tracking-widest text-[var(--color-accent)]">
                    {String(scenes[activeIdx].data.act ?? 'ACT III · WRAPPED')}
                  </p>
                  <h2
                    className="mt-4 max-w-[20ch] text-4xl leading-[1.06] text-[var(--color-ink)] sm:text-5xl tracking-tight"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    {String(scenes[activeIdx].data.headline)}
                  </h2>
                  <p className="tabular-nums mt-4 text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
                    {String(scenes[activeIdx].data.label ?? current.date)}
                  </p>
                </div>
              )}

              {scenes[activeIdx].type === 'stat' && (
                <div>
                  <p className="text-xs uppercase tracking-widest text-[var(--color-ink-muted)]">
                    {String(scenes[activeIdx].data.label)}
                  </p>
                  <p
                    className="tabular-nums mt-4 text-6xl text-[var(--color-accent)] sm:text-7xl tracking-tight"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    {String(scenes[activeIdx].data.value)}
                  </p>
                  <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
                    {String(scenes[activeIdx].data.unit ?? '')}
                  </p>

                  {Array.isArray(scenes[activeIdx].data.bars) && (
                    <div className="mt-6 space-y-2">
                      {(scenes[activeIdx].data.bars as Array<{ category: string; minutes: number }>).map(
                        (bar) => {
                          const max = Math.max(
                            1,
                            ...(scenes[activeIdx].data.bars as Array<{ minutes: number }>).map(
                              (b) => b.minutes,
                            ),
                          );
                          return (
                            <div key={bar.category} className="space-y-1">
                              <div className="tabular-nums flex justify-between text-xs text-[var(--color-ink-muted)]">
                                <span>{bar.category}</span>
                                <span>{bar.minutes} min</span>
                              </div>
                              <div className="h-2 w-full rounded-[var(--radius-full)] bg-[var(--color-canvas)]">
                                <div
                                  className="h-full rounded-[var(--radius-full)] bg-[var(--color-accent)]"
                                  style={{ width: `${Math.round((bar.minutes / max) * 100)}%` }}
                                />
                              </div>
                            </div>
                          );
                        },
                      )}
                    </div>
                  )}

                  {Array.isArray(scenes[activeIdx].data.detail) && (
                    <ul className="mt-5 space-y-1 text-sm text-[var(--color-ink)]">
                      {(scenes[activeIdx].data.detail as string[]).map((line, i) => (
                        <li key={i} className="max-w-[60ch]">
                          {line}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {scenes[activeIdx].type === 'share' && (
                <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
                  <canvas
                    ref={canvasRef}
                    className="w-48 rounded-[var(--radius-lg)] border border-[var(--color-border)]"
                    aria-label={`Shareable card for ${current.date}`}
                  />
                  <div className="space-y-3">
                    <p className="text-xs uppercase tracking-widest text-[var(--color-accent)]">
                      Share card
                    </p>
                    <p className="max-w-[40ch] text-sm text-[var(--color-ink-muted)]">
                      Rendered locally on canvas as a 1080×1350 PNG. No external upload.
                    </p>
                    <button
                      type="button"
                      onClick={handleDownloadPng}
                      className="tap-target cursor-pointer rounded-[var(--radius-md)] bg-[var(--color-accent)] px-5 text-sm font-medium text-[var(--color-accent-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] active:opacity-80 hover:opacity-90 disabled:opacity-50"
                    >
                      Download PNG
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Keep hidden canvas updated if user hasn't opened share scene yet */}
          {scenes[activeIdx]?.type !== 'share' && (
            <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
          )}

          <div className="flex justify-between">
            <button
              type="button"
              disabled={activeIdx === 0}
              onClick={() => {
                setActiveIdx((i) => Math.max(0, i - 1));
                setPlaying(false);
              }}
              className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] px-4 text-xs text-[var(--color-ink)] disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={activeIdx + 1 >= scenes.length}
              onClick={() => {
                setActiveIdx((i) => Math.min(scenes.length - 1, i + 1));
                setPlaying(false);
              }}
              className="tap-target cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border-strong)] px-4 text-xs text-[var(--color-ink)] disabled:opacity-40"
            >
              Next scene
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
