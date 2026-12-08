"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useWallet } from "@ui/wallet";
import type { PositionRow } from "@shared/types";
import { fmt6, fmt6Up, utcTime, pctBps, short, sideName, solscanAccount, solscanTx, timeLeft, tusdc, usd } from "@shared/format";
import { api, Disclaimer, ErrorBox, usePoll } from "@ui/bits";
import { buildSignSend } from "@ui/sign";
import { Cost } from "@ui/kit";
import { PriceBar } from "@ui/TripwireChart";
import dep from "../../../../deployments/devnet.json";

interface Resp { owner: string; as_of: string; spot_1e6: string; oracle_publish_time: string; positions: PositionRow[] }
interface TriggerResp { result: { status: string; signature?: string; reason?: string; message?: string; evidence?: string }; attempts: { status: string; reason?: string; evidence?: string; message?: string }[] }

/** One sentence on the second, backup check through Pyth Hermes (the relay tries it after the devnet price account). */
function hermesNote(h: TriggerResp["attempts"][number] | undefined): string {
  if (!h) return "";
  if (h.reason === "NotTouched") return " The backup check through Pyth Hermes agrees.";
  const wait = h.reason?.match(/next attempt allowed in (\d+) s/);
  if (wait) return ` The backup check through Pyth Hermes was skipped: it is rate-limited for another ${wait[1]} s.`;
  if (h.status === "unavailable") return " The backup check through Pyth Hermes was not available right now.";
  return ` Backup check through Pyth Hermes: ${h.message ?? h.reason}.`;
}

/** The project's own wallets (public keys from the deployment record), labelled wherever their positions are shown. */
const PROJECT_WALLETS: Record<string, string> = {
  [dep.farm_keeper_test_wallet]: "keeper test wallet", [dep.ui_test_wallet]: "UI test wallet (project)",
  [dep.author_wallet]: "author's wallet (project)",
  ...Object.fromEntries(dep.e2e_test_wallets.map((w) => [w, "E2E test wallet (project)"])),
};

const STATUS_CLS: Record<string, string> = {
  Active: "border-brand text-brand", Triggered: "border-up bg-upbg text-up", Claimed: "border-ink text-ink", Expired: "border-line text-sub",
};

/** Status with an icon and a word (never colour alone). */
function StatusPill({ status }: { status: string }) {
  const icon = status === "Active" ? <circle cx="6" cy="6" r="3.5" fill="currentColor" />
    : status === "Triggered" ? <path d="M6.5 1 2.5 7h3l-1 4 4-6h-3z" fill="currentColor" />
    : status === "Claimed" ? <path d="M2 6.5 5 9l5-6" stroke="currentColor" strokeWidth="1.8" fill="none" />
    : <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.8" />;
  return <span className={`pill ${STATUS_CLS[status] ?? "border-sub text-sub"}`}><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">{icon}</svg>{status}</span>;
}
const Direction = ({ kind }: { kind: "Down" | "Up" }) => (
  <span className={`font-semibold ${kind === "Down" ? "text-down" : "text-up"}`}><span aria-hidden="true">{kind === "Down" ? "↓ " : "↑ "}</span>{kind === "Down" ? "Drop" : "Rise"}</span>
);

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
      const notYet = res.reason === "NotTouched" ? " Nothing was sent and your shield is still active: press Trigger again once SOL reaches the strike." : "";
      const first = res.reason === "NotTouched" ? "Checked the latest Pyth price on devnet: SOL has not reached the strike yet." : (res.message ?? res.reason ?? "");
      setMsg((m) => ({ ...m, [p.address]: { ok: false, text: `${first}${hermesNote(hermes)}${notYet}` } }));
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
  const nowS = BigInt(Math.floor(Date.now() / 1000));
  const rows = (data?.positions ?? []).map((p) => {
    const left = BigInt(p.seconds_left);
    const graceLeft = BigInt(p.trigger_deadline_ts) - nowS;
    return { p, left, graceLeft, canTrigger: p.status === "Active" && graceLeft > 0n };
  });
  const distance = (p: PositionRow) => (p.status !== "Active" ? "–" : p.distance_bps === "0" ? "at/through strike" : pctBps(BigInt(p.distance_bps)));
  const timeCell = (r: (typeof rows)[number]) => (r.p.status !== "Active" ? "–" : r.left > 0n ? timeLeft(r.left) : r.graceLeft > 0n ? `ended · trigger window ${timeLeft(r.graceLeft)}` : "ended");

  // One primary action per row: Claim when triggered, else Trigger while it can still trigger, else the proof.
  const action = (r: (typeof rows)[number], full = false) => {
    const { p } = r, w = full ? "w-full sm:w-auto" : "";
    if (p.status === "Triggered") return (
      <button className={`btn-primary ${w}`} disabled={!isOwner || busy === p.address} onClick={() => claim(p)} title="claim_payout reads no oracle account">
        {busy === p.address ? "Claiming…" : isOwner ? `Claim ${tusdc(BigInt(p.payout))}` : "Owner can claim"}
      </button>
    );
    if (r.canTrigger) return (
      <button className={`btn-ghost ${w}`} disabled={busy === p.address} onClick={() => trigger(p)} title="Anyone can trigger; relayed by the keeper wallet. Works with the keeper off.">
        {busy === p.address ? "Checking the oracle…" : "Trigger"}
      </button>
    );
    return <Link className={`btn-ghost no-underline hover:no-underline ${w}`} href={`/positions/${p.address}`}>Proof</Link>;
  };
  const note = (p: PositionRow) => {
    const mm = msg[p.address];
    if (mm) return <p className={`text-xs ${mm.ok ? "text-up" : "text-down"}`} role="status">{mm.text} {mm.sig ? <a href={solscanTx(mm.sig)} target="_blank" rel="noreferrer">Transaction</a> : null}</p>;
    if (p.status === "Active") return <p className="text-xs text-sub">{p.trigger_ready_now ? "The current Pyth price touches this strike." : "Trigger checks the latest Pyth price; relayed by the keeper wallet."}</p>;
    return null;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-bold">Positions</h1>
        <span className="text-sm text-sub">wallet <a href={solscanAccount(owner)} target="_blank" rel="noreferrer">{short(owner, 6)}</a>{PROJECT_WALLETS[owner] ? ` · ${PROJECT_WALLETS[owner]}, not a user` : ""}{isOwner ? " (connected)" : " (view only)"}</span>
        {spot !== null ? <span className="ml-auto text-sm num">SOL/USD {usd(spot, 4)} · Pyth</span> : null}
      </div>
      {error ? <ErrorBox error={error} /> : null}
      {loading && !data ? <p className="text-sub">Reading positions from devnet…</p> : null}
      {data && rows.length === 0 ? <div className="card text-sm">No shields for this wallet yet. <Link href="/trade">Buy one on /trade</Link>.</div> : null}

      {rows.length ? (
        <div className="card hidden overflow-x-auto p-0 lg:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-sub">
                <th className="px-3 py-2 font-semibold">Status</th><th className="px-3 font-semibold">Shield</th>
                <th className="px-3 text-right font-semibold">Pays / cost <span className="font-normal">(TEST USDC)</span></th><th className="px-3 text-right font-semibold">Distance</th>
                <th className="px-3 font-semibold">Time left</th><th className="px-3 font-semibold">Bought</th><th className="px-3"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.p.address} className="border-t border-line align-top">
                  <td className="px-3 py-3"><StatusPill status={r.p.status} /></td>
                  <td className="whitespace-nowrap px-3 py-3"><Direction kind={r.p.kind} /> <span className="font-semibold num">{usd(BigInt(r.p.strike_1e6))}</span>
                    <div className="mt-1 flex gap-3 whitespace-nowrap text-xs"><Link href={`/positions/${r.p.address}`}>Proof explorer</Link><a href={solscanAccount(r.p.address)} target="_blank" rel="noreferrer">Solscan</a></div></td>
                  <td className="whitespace-nowrap px-3 py-3 text-right num">{fmt6(BigInt(r.p.payout))}<div className="text-xs text-sub" title={tusdc(BigInt(r.p.cost), 6)}>cost {fmt6Up(BigInt(r.p.cost), 4)}</div></td>
                  <td className="px-3 py-3 text-right num">{distance(r.p)}{r.p.trigger_price ? <div className="text-xs text-sub">touched {usd(BigInt(r.p.trigger_price), 4)}</div> : null}</td>
                  <td className="px-3 py-3 num">{timeCell(r)}</td>
                  <td className="whitespace-nowrap px-3 py-3 num text-sub">{utcTime(BigInt(r.p.purchase_ts))}</td>
                  <td className="px-3 py-3 text-right">{action(r)}<div className="mt-1 max-w-[14rem] text-left">{note(r.p)}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
        {rows.map((r) => {
          const p = r.p;
          return (
            <li key={p.address} className="card space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={p.status} /><Direction kind={p.kind} />
                <span className="font-semibold num">{usd(BigInt(p.strike_1e6))}</span>
                <span className="ml-auto text-sm num">pays {tusdc(BigInt(p.payout))}</span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <div><dt className="label">Distance</dt><dd className="num">{distance(p)}</dd></div>
                <div><dt className="label">Time left</dt><dd className="num">{timeCell(r)}</dd></div>
                <div><dt className="label">Cost</dt><dd><Cost v={BigInt(p.cost)} /></dd></div>
                <div><dt className="label">Bought</dt><dd className="num">{utcTime(BigInt(p.purchase_ts))}</dd></div>
                {p.trigger_price ? <div className="col-span-2"><dt className="label">Touched at</dt><dd className="num">{usd(BigInt(p.trigger_price), 4)}</dd></div> : null}
              </dl>
              {p.status === "Active" && spot !== null ? (() => {
                const k = BigInt(p.strike_1e6), gap = spot > k ? spot - k : k - spot;
                return (
                  <PriceBar spot={spot} label={`SOL ${usd(spot, 2)} now; this ${sideName(p.kind)} shield pays if SOL touches ${usd(k)}, ${pctBps(BigInt(p.distance_bps))} away.`}
                    marks={[{ v: k, text: `strike ${usd(k)}`, tone: "up" }]}
                    zone={{ from: k, to: p.kind === "Down" ? k - gap : k + gap, tone: "up", text: "pays if touched" }} />
                );
              })() : null}
              <div className="space-y-1">{action(r, true)}{note(p)}</div>
              <div className="flex gap-4 text-sm"><Link href={`/positions/${p.address}`}>Proof explorer</Link><a href={solscanAccount(p.address)} target="_blank" rel="noreferrer">Solscan</a></div>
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
