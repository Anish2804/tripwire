"use client";
import { timeLeft } from "@shared/format";
import { useClock } from "./ticker";

/** Minute resolution: "7h 15m", "18 min", "under 1 min". Seconds are not needed here (series close to new buys
 *  10 minutes before expiry), and a text that changes once a minute instead of every second costs no idle repaint. */
function coarse(secs: number): string {
  if (secs <= 0) return "ended";
  if (secs >= 3600) return timeLeft(BigInt(secs));
  if (secs > 60) return `${Math.ceil(secs / 60)} min`;
  return "under 1 min";
}

/** Time left until `to` (unix s) from the shared 1 s ticker; re-renders only when the text changes. */
export function Countdown({ to, prefix = "" }: { to: number; prefix?: string }) {
  const text = useClock((now) => `${prefix}${coarse(to - now)}`);
  return <span className="num inline-block min-w-[5.5ch]">{text ?? " "}</span>;
}
