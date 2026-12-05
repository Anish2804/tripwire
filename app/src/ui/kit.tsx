// Small shared UI pieces (no state, so usable from server and client components). Colours come from the tokens in
// app/globals.css. Green/red only for direction and outcome, always with a sign or word next to them.
import type { ReactNode } from "react";
import { fmt6Up, short, solscanAccount, solscanTx, tusdc } from "@shared/format";

type Tone = "neutral" | "strong" | "up" | "down" | "warn" | "brand";
const TONE: Record<Tone, string> = {
  neutral: "border-sub text-sub",
  strong: "border-ink bg-ink text-paper",
  up: "border-up bg-upbg text-up",
  down: "border-down bg-downbg text-down",
  warn: "border-warn bg-warnbg text-warn",
  brand: "border-brand text-brand",
};

/** Status/network label. Pass an icon or sign for up/down tones; colour is never the only signal. */
export function Pill({ tone = "neutral", icon, children, title }: { tone?: Tone; icon?: ReactNode; children: ReactNode; title?: string }) {
  return <span className={`pill ${TONE[tone]}`} title={title}>{icon}{children}</span>;
}

export function Card({ title, children, className = "" }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {title ? <h2 className="mb-2 font-bold">{title}</h2> : null}
      {children}
    </section>
  );
}

/** Label + value; numbers right-aligned with tabular figures when `numeric`. */
export function Stat({ label, value, hint, numeric = true }: { label: string; value: ReactNode; hint?: ReactNode; numeric?: boolean }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className={numeric ? "num" : ""}>{value}</div>
      {hint ? <div className="text-xs text-sub">{hint}</div> : null}
    </div>
  );
}

/** A TEST USDC cost, fee or maximum: rounded UP at `dp` decimals, full precision on hover. */
export function Cost({ v, dp = 4, bold = false }: { v: bigint; dp?: number; bold?: boolean }) {
  const Tag = bold ? "b" : "span";
  return <Tag className="num" title={tusdc(v, 6)}>{fmt6Up(v, dp)} TEST USDC</Tag>;
}

/** Option row; the parent owns the state. Disabled options carry their reason as a tooltip and visible text. */
export function Segmented<T extends string>({ label, options, value, onChange }: {
  label: string; value: T | null; onChange: (v: T) => void;
  options: { value: T; label: ReactNode; disabled?: boolean; reason?: string }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} title={o.reason}
          onClick={() => onChange(o.value)}
          className={`btn border ${value === o.value ? "border-ink bg-ink text-paper" : "border-edge bg-paper text-ink"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Placeholder with the final size reserved (prevents layout shift). */
export function Skeleton({ className = "h-5 w-full" }: { className?: string }) {
  return <span aria-hidden="true" className={`block animate-pulse rounded bg-line/60 ${className}`} />;
}

/** Status line announced to screen readers; stays on screen (no vanishing toasts). */
export function InlineStatus({ tone = "neutral", children }: { tone?: "neutral" | "up" | "down" | "warn"; children: ReactNode }) {
  const cls = tone === "up" ? "border-up bg-upbg" : tone === "down" ? "border-down bg-downbg text-down" : tone === "warn" ? "border-warn bg-warnbg" : "border-line bg-paper";
  return <div role="status" aria-live="polite" className={`rounded-md border px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

/** Ordered steps; `current` is the active index, earlier steps show as done. */
export function Stepper({ steps, current, failed = false }: { steps: string[]; current: number; failed?: boolean }) {
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Progress">
      {steps.map((s, i) => {
        const state = i < current ? "done" : i === current ? (failed ? "failed" : "active") : "todo";
        const mark = state === "done" ? "✓" : state === "failed" ? "✕" : `${i + 1}`;
        const cls = state === "done" ? "text-up" : state === "failed" ? "text-down font-semibold" : state === "active" ? "text-ink font-semibold" : "text-sub";
        return <li key={s} className={cls} aria-current={state === "active" ? "step" : undefined}><span aria-hidden="true">{mark}</span> {s}{state === "done" ? <span className="sr-only"> (done)</span> : null}</li>;
      })}
    </ol>
  );
}

/** Solscan (devnet) link for a transaction signature or an account, shortened, full value in the title. */
export function ExplorerLink({ sig, account, n = 4 }: { sig?: string; account?: string; n?: number }) {
  const v = sig ?? account ?? "";
  return <a className="font-mono" href={sig ? solscanTx(v) : solscanAccount(v)} target="_blank" rel="noreferrer" title={v}>{short(v, n)}</a>;
}

/** Native details/summary: keyboard and screen-reader friendly, no JS. */
export function Disclosure({ summary, children, open = false }: { summary: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="rounded-md border border-line bg-paper px-3 py-2 text-sm" open={open}>
      <summary className="cursor-pointer font-semibold">{summary}</summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}
