"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BreakerState } from "@shared/types";
import { explainText } from "@shared/errors";
import { utcTime } from "@shared/format";

export const DISCLAIMER = "Compensates a wick-out with fixed USDC; does not stop liquidation on your perp venue.";

export function Disclaimer() {
  return <p className="rounded-md border border-ink bg-paper px-3 py-2 text-sm font-semibold">{DISCLAIMER}</p>;
}

export function ModeBadge({ mode, asOf }: { mode: "LIVE" | "SNAPSHOT"; asOf?: string }) {
  // Where the numbers come from (LIVE devnet read vs saved SNAPSHOT). Neutral grey for LIVE so it is never read as
  // a buying status next to the breaker badge (e.g. "LIVE" beside "Paused: stale oracle").
  return mode === "LIVE"
    ? <span className="pill border-sub text-sub" title={`Read from devnet${asOf ? ` at ${asOf}` : ""}`}>LIVE DATA</span>
    : <span className="pill border-warn bg-warnbg text-warn" title={asOf}>SNAPSHOT DATA {asOf ? `· ${utcTime(Math.floor(Date.parse(asOf) / 1000))}` : ""}</span>;
}

const BREAKER: Record<BreakerState, [string, string]> = {
  LIVE: ["Buying open", "border-up text-up"],
  STALE_ORACLE: ["Paused: stale oracle", "border-warn text-warn"],
  UTIL_CAP: ["Paused: utilisation cap", "border-warn text-warn"],
  PAUSED: ["Paused by operator", "border-warn text-warn"],
  SNAPSHOT: ["Buying disabled (snapshot)", "border-warn text-warn"],
};
export function BreakerBadge({ state }: { state: BreakerState }) {
  const [t, cls] = BREAKER[state];
  return <span className={`pill ${cls}`}>{t}</span>;
}
export const ManualBadge = () => <span className="pill border-sub text-sub" title="Typed by you; not read from any venue">MANUAL</span>;

export function ErrorBox({ error }: { error: { error?: string; message: string } | null }) {
  if (!error) return null;
  return <div role="alert" className="rounded-md border border-down bg-downbg px-3 py-2 text-sm text-down">{error.message}</div>;
}

export async function api<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: { error: string; message: string } }> {
  try {
    const r = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    const body = await r.json().catch(() => null);
    if (!r.ok) return { ok: false, error: body?.message ? { error: body.error ?? "Error", message: body.message } : explainText(`HTTP ${r.status}`) };
    return { ok: true, data: body as T };
  } catch (e) {
    return { ok: false, error: explainText((e as Error).message) };
  }
}

/** Fetch now and every `ms`; keeps the last good value; exposes the last error. Paused while the tab is hidden;
 *  on return, refreshes at once if the data is older than `ms` (never more requests than the visible interval). */
export function usePoll<T>(url: string | null, ms: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<{ error: string; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const urlRef = useRef(url);
  urlRef.current = url;
  const lastRef = useRef(0);
  const load = useCallback(async () => {
    if (!urlRef.current) { setLoading(false); return; }
    lastRef.current = Date.now();
    const r = await api<T>(urlRef.current);
    if (r.ok) { setData(r.data); setError(null); } else setError(r.error);
    setLoading(false);
  }, []);
  useEffect(() => {
    setData(null); setLoading(true);
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, ms);
    const onVis = () => { if (!document.hidden && Date.now() - lastRef.current >= ms) void load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [url, ms, load]);
  return { data, error, loading, reload: load };
}
