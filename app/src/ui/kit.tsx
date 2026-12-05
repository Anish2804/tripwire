// Small shared UI pieces (no state, so usable from server and client components). Colours come from the tokens in
// app/globals.css. Green/red only for direction and outcome, always with a sign or word next to them.
import type { ReactNode } from "react";
import { fmt6Up, short, solscanAccount, solscanTx, tusdc } from "@shared/format";

/** A TEST USDC cost, fee or maximum: rounded UP at `dp` decimals, full precision on hover. */
export function Cost({ v, dp = 4, bold = false }: { v: bigint; dp?: number; bold?: boolean }) {
  const Tag = bold ? "b" : "span";
  return <Tag className="num" title={tusdc(v, 6)}>{fmt6Up(v, dp)} TEST USDC</Tag>;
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
