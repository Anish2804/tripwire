"use client";
// One shared 1 s clock for countdowns. A single interval for the whole app, stopped while the tab is hidden and
// while nothing is subscribed. Only small leaf components subscribe, so a tick never re-renders a page.
import { useEffect, useRef, useState } from "react";

const subs = new Set<(now: number) => void>();
let timer: ReturnType<typeof setInterval> | null = null;
const nowSec = () => Math.floor(Date.now() / 1000);
const tick = () => { const n = nowSec(); subs.forEach((f) => f(n)); };
function sync() {
  const want = subs.size > 0 && typeof document !== "undefined" && !document.hidden;
  if (want && !timer) { tick(); timer = setInterval(tick, 1000); }
  if (!want && timer) { clearInterval(timer); timer = null; }
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", sync);

/** A value derived from the clock (e.g. a countdown string). The component re-renders only when the derived value
 *  changes (React skips identical state), so "7h 15m" costs one render a minute, not one a second.
 *  `null` on the server and on the first client render. */
export function useClock<T extends string | number>(derive: (nowSec: number) => T): T | null {
  const [v, setV] = useState<T | null>(null);
  const ref = useRef(derive);
  ref.current = derive;
  useEffect(() => {
    const f = (n: number) => setV(ref.current(n));
    f(nowSec());
    subs.add(f); sync();
    return () => { subs.delete(f); sync(); };
  }, []);
  return v;
}
