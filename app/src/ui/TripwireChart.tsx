// The Tripwire chart: recent Pyth SOL/USD prices, the strike line, the payout zone beyond it and the protection
// window to expiry. Plain SVG, no library, no animation loop: it re-renders only when new data arrives, and the
// strike line and spot marker move with a CSS transform transition (off under prefers-reduced-motion).
// Prices are bigint 1e6 everywhere; they become plain numbers only to place pixels. Every label is formatted from
// the bigint values (CLAUDE.md rule 2).
import { sideName, utcTime, pctBps, usd } from "@shared/format";

export type PricePoint = { t: number; p: bigint }; // Pyth publish_time (unix s), price 1e6

const W = 1000, H = 400; // SVG user units; stretched to the box (preserveAspectRatio="none"), strokes stay 1-2 px
const PAD_T = 16, PAD_B = 16, PAD_R = 250; // right gutter keeps the strike/price labels clear of the lines
const NOW_X = 560; // history left of "now", protection window right of it (two separate time scales, both labelled)
const END_X = W - PAD_R;
/** Expiry label for the axis: the time if it is today, otherwise the date (keeps it short on phones). */
const shortTime = (unix: number) => {
  const d = new Date(unix * 1000);
  return d.toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10)
    ? `${d.toISOString().slice(11, 16)} UTC`
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};
const px = (x: number) => `${(x / W) * 100}%`;
/** Vertical placement by transform (box height is the CSS variable --ch): moving labels never counts as layout shift. */
const ty = (y: number, extra = "") => ({ transform: `translateY(calc(${(y / H).toFixed(4)} * var(--ch) - 50%))${extra}` });

function signedPct(from: bigint, to: bigint): string {
  if (from <= 0n) return "";
  // rounded to the nearest 0.01% exactly like the server's distance_from_spot, so both show the same number
  const d = to - from, bps = ((d < 0n ? -d : d) * 10_000n + from / 2n) / from;
  return `${d < 0n ? "−" : "+"}${pctBps(bps)}`;
}

export function TripwireChart({ points, spot, strike, kind, nowTs, expiryTs, payoutText, purchaseTs, stale = false, idPrefix = "twc" }: {
  points: PricePoint[]; spot: bigint; strike: bigint | null; kind: "Down" | "Up"; nowTs: number; expiryTs: number | null;
  payoutText?: string; purchaseTs?: number; stale?: boolean; idPrefix?: string;
}) {
  const pts = points.length ? points : [{ t: nowTs, p: spot }];
  // y range: every price shown plus the strike, padded; at least 1% of spot tall so a flat market is not a flat line
  let lo = pts.reduce((a, q) => (q.p < a ? q.p : a), spot), hi = pts.reduce((a, q) => (q.p > a ? q.p : a), spot);
  if (strike !== null) { if (strike < lo) lo = strike; if (strike > hi) hi = strike; }
  const minSpan = spot / 100n;
  if (hi - lo < minSpan) { const mid = (hi + lo) / 2n; lo = mid - minSpan / 2n; hi = mid + minSpan / 2n; }
  const pad = (hi - lo) / 6n; lo -= pad; hi += pad;
  const span = Number(hi - lo) || 1;
  const y = (p: bigint) => PAD_T + (Number(hi - p) / span) * (H - PAD_T - PAD_B);

  const t0 = pts[0].t, t1 = Math.max(nowTs, pts[pts.length - 1].t);
  const hx = (t: number) => (t1 === t0 ? NOW_X : (t - t0) / (t1 - t0) * NOW_X);
  const line = pts.map((q) => `${hx(q.t).toFixed(1)},${y(q.p).toFixed(1)}`).join(" ");
  const spotY = y(spot);
  const strikeY = strike !== null ? y(strike) : null;
  const zoneTop = strikeY === null ? 0 : kind === "Down" ? strikeY : PAD_T;
  const zoneH = strikeY === null ? 0 : kind === "Down" ? H - PAD_B - strikeY : strikeY - PAD_T;
  const minutes = Math.max(0, Math.round((t1 - t0) / 60));
  const purchaseX = purchaseTs !== undefined && purchaseTs >= t0 && purchaseTs <= t1 ? hx(purchaseTs) : null;
  const dist = strike !== null ? signedPct(spot, strike) : "";
  const labelsClash = strikeY !== null && Math.abs(strikeY - spotY) < 44; // keep spot and strike labels apart

  const desc = [
    `SOL/USD ${usd(spot, 4)} now${stale ? " (price is stale)" : ""}.`,
    strike !== null ? `A ${sideName(kind)} shield pays${payoutText ? ` ${payoutText}` : ""} if SOL touches ${usd(strike)} (${dist} from now)${expiryTs ? ` before ${utcTime(expiryTs)}` : ""}.` : "No strike selected.",
    points.length > 1 ? `${points.length} Pyth prices recorded over the last ${minutes} min, between ${usd(lo + pad, 2)} and ${usd(hi - pad, 2)}.` : "Collecting prices: one point per data refresh.",
  ].join(" ");

  return (
    <figure className="m-0">
      <div className="relative h-[var(--ch)] w-full [--ch:13rem] sm:[--ch:15rem]" role="img" aria-labelledby={`${idPrefix}-d`}>
        <span id={`${idPrefix}-d`} className="sr-only">{desc}</span>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
          {/* protection window (now to expiry) and the payout zone beyond the strike inside it */}
          <rect x={NOW_X} y={PAD_T} width={END_X - NOW_X} height={H - PAD_T - PAD_B} className="fill-wash" />
          {strikeY !== null ? <rect x={NOW_X} y={zoneTop} width={END_X - NOW_X} height={Math.max(0, zoneH)} className="fill-upbg" /> : null}
          <line x1={0} x2={END_X} y1={H - PAD_B} y2={H - PAD_B} className="stroke-line" vectorEffect="non-scaling-stroke" />
          <line x1={NOW_X} x2={NOW_X} y1={PAD_T} y2={H - PAD_B} className="stroke-sub" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          {points.length > 1 ? <polyline points={line} fill="none" className={stale ? "stroke-sub" : "stroke-ink"} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" /> : null}
          {purchaseX !== null ? <line x1={purchaseX} x2={purchaseX} y1={PAD_T} y2={H - PAD_B} className="stroke-brand" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" /> : null}
          {strikeY !== null ? (
            <g className="transition-transform duration-300" style={{ transform: `translateY(${strikeY}px)` }}>
              <line x1={0} x2={END_X} y1={0} y2={0} className="stroke-up" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
            </g>
          ) : null}
        </svg>
        {/* labels and the spot marker are HTML so text stays the same size at every width */}
        <span aria-hidden="true" className={`absolute top-0 h-3 w-3 rounded-full border-2 border-paper transition-transform duration-300 ${stale ? "bg-sub" : "bg-ink"}`} style={{ left: px(NOW_X), ...ty(spotY, " translateX(-50%)") }} />
        <span aria-hidden="true" className="absolute right-0 top-0 text-xs font-semibold num transition-transform duration-300" style={ty(labelsClash ? (spotY < strikeY! ? spotY - 22 : spotY + 22) : spotY)}>SOL {usd(spot, 2)}</span>
        {strikeY !== null ? (
          <span aria-hidden="true" className="absolute right-0 top-0 text-xs font-semibold text-up num transition-transform duration-300" style={ty(labelsClash ? (strikeY > spotY ? strikeY + 22 : strikeY - 22) : strikeY)}>Strike {usd(strike!)}</span>
        ) : null}
        {purchaseX !== null ? <span aria-hidden="true" className="absolute top-0 text-xs text-brand" style={{ left: `calc(${px(purchaseX)} + 0.25rem)` }}>bought</span> : null}
      </div>
      <div aria-hidden="true" className="relative mt-1 h-4 text-xs text-sub">
        <span className="absolute left-0">{points.length > 1 ? `${minutes} min ago` : "collecting…"}</span>
        <span className="absolute -translate-x-1/2 font-semibold text-ink" style={{ left: px(NOW_X) }}>now</span>
        {expiryTs ? <span className="absolute right-0">ends {shortTime(expiryTs)}</span> : null}
      </div>
      <figcaption className="mt-1 text-xs text-sub">
        Left of “now”: Pyth SOL/USD prices this page has read since you opened it (one per refresh). Right: the protection window to expiry, on its own time scale. Shaded green: where a touch pays.
      </figcaption>
    </figure>
  );
}

/** Mini version: a price line with markers and one shaded zone (no time axis). Values are bigint 1e6. */
export function PriceBar({ spot, marks, zone, label }: {
  spot: bigint; label: string;
  marks: { v: bigint; text: string; tone: "ink" | "up" | "down" | "warn" | "brand" }[];
  zone?: { from: bigint; to: bigint; tone: "up" | "warn"; text: string };
}) {
  const vals = [spot, ...marks.map((m) => m.v), ...(zone ? [zone.from, zone.to] : [])];
  let lo = vals.reduce((a, v) => (v < a ? v : a)), hi = vals.reduce((a, v) => (v > a ? v : a));
  const pad = (hi - lo) / 8n || spot / 200n; lo -= pad; hi += pad;
  const pos = (v: bigint) => `${(Number(v - lo) / Number(hi - lo || 1n)) * 100}%`;
  const TONE = { ink: "bg-ink", up: "bg-up", down: "bg-down", warn: "bg-warn", brand: "bg-brand" } as const;
  const zl = zone ? (zone.from < zone.to ? zone.from : zone.to) : 0n, zh = zone ? (zone.from < zone.to ? zone.to : zone.from) : 0n;
  return (
    <div role="img" aria-label={label} className="w-full">
      <div className="relative h-3 rounded bg-wash">
        {zone ? <div className={`absolute inset-y-0 rounded ${zone.tone === "up" ? "bg-upbg" : "bg-warnbg"}`} style={{ left: pos(zl), width: `calc(${pos(zh)} - ${pos(zl)})` }} /> : null}
        {marks.map((m) => <div key={m.text} className={`absolute -top-1 h-5 w-0.5 ${TONE[m.tone]}`} style={{ left: pos(m.v) }} />)}
        <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper bg-ink" style={{ left: pos(spot) }} />
      </div>
      <div aria-hidden="true" className="mt-1 flex flex-wrap gap-x-3 text-xs text-sub">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-ink" />SOL {usd(spot, 2)}</span>
        {marks.map((m) => <span key={m.text}><span className={`mr-1 inline-block h-2 w-0.5 ${TONE[m.tone]}`} />{m.text}</span>)}
        {zone ? <span><span className={`mr-1 inline-block h-2 w-3 rounded-sm ${zone.tone === "up" ? "bg-upbg" : "bg-warnbg"}`} />{zone.text}</span> : null}
      </div>
    </div>
  );
}
