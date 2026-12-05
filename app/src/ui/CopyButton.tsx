"use client";
import { useState } from "react";

/** Copies `text`; "Copied" stays visible for 1.5 s and is announced to screen readers. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn-ghost min-h-[44px] px-2 py-1 text-xs" aria-label={`${label} ${text}`}
      onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>
      <span aria-live="polite" className="inline-block min-w-[3.5rem] text-center">{done ? "Copied" : label}</span>
    </button>
  );
}
