"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useWallet } from "@ui/wallet";
import type { PositionRow } from "@shared/types";
import { localTime, pctBps, short, solscanAccount, solscanTx, timeLeft, tusdc, usd } from "@shared/format";
import { api, Disclaimer, ErrorBox, usePoll } from "@ui/bits";
import { buildSignSend } from "@ui/sign";
import { Cost } from "@ui/kit";
import { PriceBar } from "@ui/TripwireChart";
import dep from "../../../../deployments/devnet.json";

interface Resp { owner: string; as_of: string; spot_1e6: string; oracle_publish_time: string; positions: PositionRow[] }
interface TriggerResp { result: { status: string; signature?: string; reason?: string; message?: string; evidence?: string }; attempts: { status: string; reason?: string; evidence?: string; message?: string }[] }

/** The project's own wallets (public keys from the deployment record), labelled wherever their positions are shown. */
const PROJECT_WALLETS: Record<string, string> = {
  [dep.farm_keeper_test_wallet]: "keeper test wallet", [dep.ui_test_wallet]: "UI test wallet (project)",
};

const STATUS_CLS: Record<string, string> = {
  Active: "border-brand text-brand", Triggered: "border-up bg-upbg text-up", Claimed: "border-ink text-ink", Expired: "border-line text-sub",
};

// Shown when no wallet is connected and no ?owner= is given. Also the server-rendered fallback when the URL has no
// ?owner=, so a first visit paints it from HTML (fast LCP) and nothing moves if the browser has no wallet either.
function NoOwner() {
  return (
    <div className="space-y-3">
      <div className="card text-sm">Connect Phantom or Solflare to see your shields, or open <code>/positions?owner=&lt;address&gt;</code> to view any wallet.</div>
      {/* No wallet (e.g. a judge): real devnet positions to inspect, labelled as the project's own wallets, never as users. */}
      <div className="card space-y-2 text-sm">
        <h2 className="font-bold">No wallet? See real devnet positions</h2>
        <p className="text-sub">These wallets belong to the Tripwire project, not to users. View only.</p>
        <ul className="space-y-1">
          <li><Link href={`/positions?owner=${dep.farm_keeper_test_wallet}`}>Keeper test wallet</Link> <span className="text-sub">· the touch-farm bot: buys, triggers and claims from the real Pyth feed</span></li>
          <li><Link href={`/positions?owner=${dep.ui_test_wallet}`}>UI test wallet (project)</Link> <span className="text-sub">· signed through the app&apos;s own routes, including the Autopilot buy</span></li>
        </ul>
      </div>
    </div>
  );
}

function Positions() {
  const wallet = useWallet();
  const q = useSearchParams();
  const owner = q.get("owner") ?? wallet.publicKey?.toBase58() ?? null;
  const { data, error, loading, reload } = usePoll<Resp>(owner ? `/api/positions?owner=${owner}` : null, 20_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Record<string, { ok: boolean; text: string; sig?: string }>>({});
  const isOwner = !!wallet.publicKey && wallet.publicKey.toBase58() === owner;

  async function trigger(p: PositionRow) {
    setBusy(p.address);
    const r = await api<TriggerResp>("/api/hermes/update", { method: "POST", body: JSON.stringify({ position: p.address }) });
    setBusy(null);
    if (!r.ok) { setMsg((m) => ({ ...m, [p.address]: { ok: false, text: r.error.message } })); return; }
    const res = r.data.result;
    if (res.status === "triggered") setMsg((m) => ({ ...m, [p.address]: { ok: true, text: "Triggered (relayed by keeper wallet). You can claim now.", sig: res.signature } }));
    else {
      const hermes = r.data.attempts.find((a) => a.evidence === "hermes");
      setMsg((m) => ({ ...m, [p.address]: { ok: false, text: `${res.message ?? res.reason}${hermes ? ` (Hermes: ${hermes.reason})` : ""}` } }));
    }
    void reload();
  }

  async function claim(p: PositionRow) {
    setBusy(p.address);
    const r = await buildSignSend(wallet, "/api/tx/claim", { position: p.address }, (s) => setMsg((m) => ({ ...m, [p.address]: { ok: true, text: s } })));
    setBusy(null);
    setMsg((m) => ({ ...m, [p.address]: r.ok ? { ok: true, text: `Claimed ${tusdc(BigInt(p.payout))}.`, sig: r.sent.signature } : { ok: false, text: r.error.message } }));
    void reload();
  }

  if (!owner) return <NoOwner />;

  const spot = data ? BigInt(data.spot_1e6) : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-bold">Positions</h1>
        <span className="text-sm text-sub">wallet <a href={solscanAccount(owner)} target="_blank" rel="noreferrer">{short(owner, 6)}</a>{PROJECT_WALLETS[owner] ? ` · ${PROJECT_WALLETS[owner]}, not a user` : ""}{isOwner ? " (connected)" : " (view only)"}</span>
        {spot !== null ? <span className="ml-auto text-sm num">SOL/USD {usd(spot, 4)} · Pyth</span> : null}
      </div>
      {error ? <ErrorBox error={error} /> : null}
      {loading && !data ? <p className="text-sub">Reading positions from devnet…</p> : null}
      {data && data.positions.length === 0 ? <div className="card text-sm">No shields for this wallet yet. <Link href="/trade">Buy one on /trade</Link>.</div> : null}
      <ul className="space-y-3">
        {data?.positions.map((p) => {
          const left = BigInt(p.seconds_left);
          const graceLeft = BigInt(p.trigger_deadline_ts) - BigInt(Math.floor(Date.now() / 1000));
          const canTrigger = p.status === "Active" && graceLeft > 0n;
          const mm = msg[p.address];
          return (
            <li key={p.address} className="card">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`pill ${STATUS_CLS[p.status]}`}>{p.status}</span>
                <span className={`font-semibold ${p.kind === "Down" ? "text-down" : "text-up"}`}>{p.kind}</span>
                <span className="font-semibold num">{usd(BigInt(p.strike_1e6))}</span>
                <span className="text-sm text-sub">pays {tusdc(BigInt(p.payout))} · cost <Cost v={BigInt(p.cost)} /></span>
                <Link className="ml-auto text-sm" href={`/positions/${p.address}`}>Proof explorer</Link>
                <a className="text-sm" href={solscanAccount(p.address)} target="_blank" rel="noreferrer">Solscan</a>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                <div><dt className="label">Distance to strike</dt><dd className="num">{p.status === "Active" ? (p.distance_bps === "0" ? "at/through strike" : pctBps(BigInt(p.distance_bps))) : "–"}</dd></div>
                <div><dt className="label">Time left</dt><dd className="num">{p.status === "Active" ? (left > 0n ? timeLeft(left) : `ended · trigger window ${timeLeft(graceLeft)}`) : "–"}</dd></div>
                <div><dt className="label">Bought</dt><dd className="num">{localTime(BigInt(p.purchase_ts))}</dd></div>
                <div><dt className="label">Trigger price</dt><dd className="num">{p.trigger_price ? usd(BigInt(p.trigger_price), 4) : "–"}</dd></div>
              </dl>
              {p.status === "Active" && spot !== null ? (() => {
                const k = BigInt(p.strike_1e6), gap = spot > k ? spot - k : k - spot;
                return (
                  <div className="mt-3 max-w-md">
                    <PriceBar spot={spot} label={`SOL ${usd(spot, 2)} now; this ${p.kind} shield pays if SOL touches ${usd(k)}, ${pctBps(BigInt(p.distance_bps))} away.`}
                      marks={[{ v: k, text: `strike ${usd(k)}`, tone: "up" }]}
                      zone={{ from: k, to: p.kind === "Down" ? k - gap : k + gap, tone: "up", text: "pays if touched" }} />
                  </div>
                );
              })() : null}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {canTrigger ? (
                  <button className="btn-ghost" disabled={busy === p.address} onClick={() => trigger(p)} title="Anyone can trigger; relayed by the keeper wallet. Works with the keeper off.">
                    {busy === p.address ? "Checking the oracle…" : "Trigger"}
                  </button>
                ) : null}
                {p.status === "Triggered" ? (
                  <button className="btn-primary" disabled={!isOwner || busy === p.address} onClick={() => claim(p)} title="claim_payout reads no oracle account">
                    {isOwner ? `Claim ${tusdc(BigInt(p.payout))}` : "Owner can claim"}
                  </button>
                ) : null}
                {canTrigger ? <span className="text-xs text-sub">{p.trigger_ready_now ? "The current Pyth price touches this strike." : "Trigger is checked against the latest Pyth price; relayed by keeper wallet."}</span> : null}
              </div>
              {mm ? (
                <p className={`mt-2 text-sm ${mm.ok ? "text-up" : "text-down"}`}>
                  {mm.text} {mm.sig ? <a href={solscanTx(mm.sig)} target="_blank" rel="noreferrer">Transaction</a> : null}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function PositionsPage({ searchParams }: { searchParams?: { owner?: string } }) {
  // The disclaimer sits outside the client-only boundary (useSearchParams), so it is in the server HTML.
  return (
    <div className="space-y-4">
      <Disclaimer />
      <Suspense fallback={searchParams?.owner ? <p className="text-sub">Reading positions from devnet…</p> : <NoOwner />}><Positions /></Suspense>
    </div>
  );
}
