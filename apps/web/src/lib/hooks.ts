import { useEffect, useRef, useState } from 'react';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

export function useMediaQuery(queryString: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(queryString).matches : false,
  );
  useEffect(() => {
    const query = window.matchMedia(queryString);
    const update = () => setMatches(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [queryString]);
  return matches;
}

/**
 * Tweens a vector of PM2.5 values when the selected hour changes so column
 * heights glide instead of jumping. Null stays null (missing data is never
 * animated through zero).
 */
export function useInterpolatedValues(
  target: (number | null)[],
  durationMs: number,
  enabled: boolean,
): (number | null)[] {
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);
  const rafRef = useRef<number | null>(null);
  const key = target.map((v) => (v == null ? 'x' : v.toFixed(2))).join(',');

  useEffect(() => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    if (!enabled || durationMs <= 0) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }
    const from = currentRef.current.length === target.length ? currentRef.current : target;
    const start = performance.now();
    let cancelled = false;
    const tick = (now: number) => {
      if (cancelled) return;
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - t) ** 3;
      const next = target.map((to, i) => {
        if (to == null) return null;
        const fromValue = from[i] ?? to;
        return fromValue + (to - fromValue) * eased;
      });
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, durationMs, enabled]);

  // If the dataset itself changes length (e.g. live reload), snap immediately.
  useEffect(() => {
    if (display.length !== target.length) {
      currentRef.current = target;
      setDisplay(target);
    }
  }, [target, display.length]);

  return display;
}
