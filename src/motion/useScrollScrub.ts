import { useEffect, useState, type RefObject } from 'react';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

/**
 * Scroll-as-playhead hook inspired by cinematic-scroll craft.md:
 * - Tracks normalized scroll progress [0..1] inside trackRef (works forward and backward).
 * - Smooths via exponential follow: s += (goal - s) * (1 - exp(-dt / 120)).
 * - Renders without easing when prefers-reduced-motion is enabled.
 */
export function useScrollScrub(trackRef: RefObject<HTMLElement | null>): number {
  const reduced = usePrefersReducedMotion();
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (reduced) return;
    let rafId = 0;
    let current = 0;
    let lastTime = performance.now();

    function computeGoal(): number {
      const el = trackRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const scrollable = Math.max(1, el.offsetHeight - window.innerHeight);
      const raw = -rect.top / scrollable;
      return Math.max(0, Math.min(1, raw));
    }

    function tick(now: number) {
      const dt = Math.min(64, Math.max(1, now - lastTime));
      lastTime = now;
      const goal = computeGoal();
      current += (goal - current) * (1 - Math.exp(-dt / 120));
      if (Math.abs(goal - current) < 0.0005) current = goal;
      setProgress(current);
      if (Math.abs(goal - current) >= 0.0005) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    }

    function schedule() {
      if (!rafId) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    }

    current = computeGoal();
    setProgress(current);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [trackRef, reduced]);

  return progress;
}

/**
 * Computes opacity/translateY window for a scene so captions sit flat during reading
 * and reverse seamlessly when scrolling up.
 */
export function sceneWindow(
  progress: number,
  start: number,
  end: number,
  keepOpenAtEnd = false,
): { opacity: number; y: number } {
  const span = Math.max(0.01, end - start);
  const local = (progress - start) / span;
  if (local <= 0) return { opacity: 0, y: 18 };
  if (local >= 1) return keepOpenAtEnd ? { opacity: 1, y: 0 } : { opacity: 0, y: -18 };

  if (local < 0.2) {
    const t = local / 0.2;
    const eased = 1 - Math.pow(1 - t, 3);
    return { opacity: eased, y: (1 - eased) * 18 };
  }
  if (!keepOpenAtEnd && local > 0.82) {
    const t = (local - 0.82) / 0.18;
    const eased = Math.pow(t, 2);
    return { opacity: 1 - eased, y: -eased * 18 };
  }
  return { opacity: 1, y: 0 };
}
