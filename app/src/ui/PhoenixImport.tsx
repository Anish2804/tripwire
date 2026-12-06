"use client";
// D117: read the visitor's real Phoenix SOL perp position (mainnet, read-only, public API, nothing to sign) and hand
// it to the page: side, size, entry, Phoenix's own liquidation price, and the basis-adjusted Pyth strike.
import { useState } from "react";
import { useWallet } from "./wallet";
import { api } from "./bits";

export type PhoenixPos = {
  subaccount: number; side: "long" | "short"; risk_tier: string | null;
  size: { value_1e6: string }; entry: { value_1e6: string; display: string };
  liquidation: { value_1e6: string; display: string } | null;
  pyth_equivalent: { value_1e6: string } | null;
  suggested_strike: { value_1e6: string; display: string; kind: "Down" | "Up"; listable: boolean; range: { lo: string; hi: string } } | null;
};
type Resp = { owner: string; fetched_at: string; gap: { display: string } | null; buffer_bps: string; positions: PhoenixPos[] };

/** 1e6 fixed point -> plain decimal for an input box ("45.79", "61.85"). */
export const plain = (v: bigint, dp = 2) => {
  const neg = v < 0n; const a = neg ? -v : v; const q = 10n ** BigInt(6 - dp);
  const r = a / q; const s = `${r / 10n ** BigInt(dp)}.${(r % 10n ** BigInt(dp)).toString().padStart(dp, "0")}`;
  return (neg ? "-" : "") + s;
};

export function PhoenixImport({ onPick, compact = false }: { onPick: (p: PhoenixPos, meta: { gap: string | null; buffer_bps: string; fetched_at: string }) => void; compact?: boolean }) {
  const wallet = useWallet();
  const mine = wallet.publicKey?.toBase58() ?? "";
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const owner = (addr.trim() || mine);

  async function read() {
    setBusy(true); setErr(null); setRes(null);
    const r = await api<Resp>(`/api/phoenix/position?owner=${encodeURIComponent(owner)}`);
    setBusy(false);
    if (!r.ok) { setErr(r.error.message); return; }
    setRes(r.data);
    const usable = r.data.positions.filter((p) => p.liquidation);
    if (usable.length === 1) onPick(usable[0], { gap: r.data.gap?.display ?? null, buffer_bps: r.data.buffer_bps, fetched_at: r.data.fetched_at });
  }

  return (
    <div className={`rounded-md border border-line bg-wash ${compact ? "p-3" : "p-4"} text-sm`}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[14rem] flex-1">
          <span className="label">Phoenix wallet (mainnet, read-only)</span>
          <input className="input num mt-1" placeholder={mine ? `Connected: ${mine.slice(0, 4)}…${mine.slice(-4)}` : "Paste a wallet address"} value={addr} onChange={(e) => setAddr(e.target.value)} spellCheck={false} autoComplete="off" />
        </label>
        <button type="button" className="btn border border-edge bg-paper px-3" onClick={() => void read()} disabled={busy || !owner} aria-busy={busy}>{busy ? "Reading…" : "Read my Phoenix position"}</button>
      </div>
      <p className="mt-1 text-xs text-sub">Same wallet address as on Phoenix. Read from Phoenix&apos;s public API; nothing is signed and nothing moves.</p>
      {err ? <p role="status" className="mt-2 text-xs text-down">{err}</p> : null}
      {res && res.positions.length === 0 ? <p role="status" className="mt-2 text-xs text-sub">No open SOL perp position on Phoenix for this wallet.</p> : null}
      {res && res.positions.length > 0 ? (
        <ul className="mt-2 space-y-1" role="status">
          {res.positions.map((p) => (
            <li key={p.subaccount} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-paper px-3 py-2">
              <span className="num">
                {p.side === "long" ? "Long" : "Short"} {plain(BigInt(p.size.value_1e6))} SOL @ {p.entry.display}
                {p.liquidation ? <> · Phoenix liquidation <b>{p.liquidation.display}</b></> : <> · <span className="text-sub">no liquidation level (Phoenix returned none)</span></>}
                {p.subaccount ? <span className="text-sub"> · subaccount {p.subaccount}</span> : null}
              </span>
              {p.liquidation ? <button type="button" className="text-xs font-semibold underline" onClick={() => onPick(p, { gap: res.gap?.display ?? null, buffer_bps: res.buffer_bps, fetched_at: res.fetched_at })}>Use this</button> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
