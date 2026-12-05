"use client";
// Review -> Sign -> Send -> Confirmed, driven by the real progress messages of buildSignSend / revokeInBrowser
// (server simulation, wallet approval, submission, confirmation). Stays on screen after success or failure.
import { useCallback, useRef, useState } from "react";
import { Stepper } from "./kit";

export const TX_STEPS = ["Review (simulated on devnet)", "Sign in wallet", "Send", "Confirmed"];
/** Revoke never touches the Tripwire server: the wallet signs and the browser sends it to devnet itself. */
export const BROWSER_STEPS = ["Sign in wallet", "Send from your browser", "Confirmed"];
const indexOf = (msg: string) => (/^Checking/.test(msg) ? 0 : /^Approve/.test(msg) ? 1 : /^(Sending|Confirming)/.test(msg) ? 2 : -1);

export type TxPhase = { current: number; failed: boolean; steps: string[] } | null;

/** `onStep` goes to buildSignSend; call `end(ok)` with the outcome. `label` is the live message for the button. */
export function useTxSteps(browserOnly = false) {
  const steps = browserOnly ? BROWSER_STEPS : TX_STEPS, off = browserOnly ? 1 : 0;
  const [phase, setPhase] = useState<TxPhase>(null);
  const [label, setLabel] = useState<string | null>(null);
  const last = useRef(0);
  const onStep = useCallback((msg: string) => {
    const i = indexOf(msg);
    if (i >= off) last.current = i - off;
    setLabel(msg);
    setPhase({ current: last.current, failed: false, steps });
  }, [off, steps]);
  const start = useCallback((msg = "Checking your balances…") => { last.current = 0; setLabel(msg); setPhase({ current: 0, failed: false, steps }); }, [steps]);
  const end = useCallback((ok: boolean) => { setLabel(null); setPhase(ok ? { current: steps.length, failed: false, steps } : { current: last.current, failed: true, steps }); }, [steps]);
  const reset = useCallback(() => { setLabel(null); setPhase(null); }, []);
  return { phase, label, onStep, start, end, reset };
}

export function TxSteps({ phase }: { phase: TxPhase }) {
  if (!phase) return null;
  return <div className="rounded-md border border-line px-3 py-2"><Stepper steps={phase.steps} current={phase.current} failed={phase.failed} /></div>;
}
