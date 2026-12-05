"use client";
// Recent Pyth SOL/USD prices for the Tripwire chart, collected from the /api/markets responses the page already
// polls (no new request). One point per new Pyth publish_time, LIVE data only (a saved snapshot is not a recent
// price). Kept in sessionStorage so the line survives moving between pages in this tab; points older than 2 h drop.
import { useEffect, useState } from "react";
import type { Markets } from "@shared/types";
import type { PricePoint } from "./TripwireChart";

const KEY = "tw-px-v1", MAX = 480, MAX_AGE = 2 * 3600;

function load(): PricePoint[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as [number, string][];
    const cut = Date.now() / 1000 - MAX_AGE;
    return raw.filter(([t, p]) => Number.isFinite(t) && t > cut && /^\d+$/.test(p)).map(([t, p]) => ({ t, p: BigInt(p) }));
  } catch { return []; }
}
function save(pts: PricePoint[]) {
  try { sessionStorage.setItem(KEY, JSON.stringify(pts.map((q) => [q.t, q.p.toString()]))); } catch { /* storage blocked: memory only */ }
}

export function usePriceHistory(m: Markets | null): PricePoint[] {
  const [pts, setPts] = useState<PricePoint[]>([]);
  useEffect(() => { setPts(load()); }, []);
  const t = m?.mode === "LIVE" ? Number(m.oracle.publish_time) : null;
  const p = m?.mode === "LIVE" ? m.oracle.spot.value_1e6 : null;
  useEffect(() => {
    if (t === null || p === null || !/^\d+$/.test(p)) return;
    setPts((cur) => {
      const base = cur.length ? cur : load();
      if (base.length && base[base.length - 1].t >= t) return base;
      const next = [...base, { t, p: BigInt(p) }].slice(-MAX);
      save(next);
      return next;
    });
  }, [t, p]);
  return pts;
}
