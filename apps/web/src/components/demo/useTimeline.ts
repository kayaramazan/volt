'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Drives a looping demo as a list of steps, each shown for `durations[i]` ms.
 *
 * - The server render and the first client render show `initialStep`. By
 *   default that is `finalStep` (the finished state), so visitors without
 *   JavaScript and crawlers see a complete picture; playback then rewinds to
 *   step 0 the first time the demo scrolls into view. A demo that is on screen
 *   at load (the hero) passes `initialStep: 0` so it starts without flashing
 *   the finished state first.
 * - Playback pauses while the demo is off screen or the tab is hidden.
 * - `prefers-reduced-motion: reduce` keeps the final step and never animates.
 * - `toggle` pauses and resumes (WCAG 2.2.2: moving content longer than 5 s
 *   needs a pause control).
 */
export function useTimeline(
  durations: readonly number[],
  finalStep: number,
  { initialStep = finalStep }: { initialStep?: number } = {},
) {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(initialStep);
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  // null until the media query has been read on the client.
  const [reduced, setReduced] = useState<boolean | null>(null);
  const [paused, setPaused] = useState(false);
  const started = useRef(initialStep === 0);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), { threshold: 0.35 });
    io.observe(el);
    const onVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const playing = inView && pageVisible && reduced === false && !paused;

  useEffect(() => {
    if (!playing) return;
    if (!started.current) {
      // First time on screen: rewind from the finished state to the start.
      started.current = true;
      const t = window.setTimeout(() => setStep(0), 400);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setStep((s) => (s + 1) % durations.length), durations[step] ?? 1000);
    return () => window.clearTimeout(t);
  }, [playing, step, durations]);

  const toggle = useCallback(() => setPaused((p) => !p), []);

  return {
    ref,
    /** Step to render. Reduced motion always shows the finished state. */
    step: reduced === null ? initialStep : reduced ? finalStep : step,
    /** Whether the pause control should be offered at all. */
    animated: reduced === false,
    paused,
    toggle,
  };
}
