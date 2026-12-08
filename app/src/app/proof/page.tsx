"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useConnectWallet, useWallet } from "@ui/wallet";
import { CopyButton } from "@ui/CopyButton";
import { MIN_SOL, readFunds, solText, type Funds } from "@ui/funds";
import type { PositionRow } from "@shared/types";
import dep from "../../../../deployments/devnet.json";
import tests from "../../../data/test-results.json";
import milestones from "../../../data/milestones.json";
import proofs from "../../../data/proofs.json";
import { fmt6, short, solscanAccount, solscanTx, utcTime } from "@shared/format";
import { api, Disclaimer, ErrorBox, usePoll } from "@ui/bits";

interface Ledger {
  as_of: string; program: string;
  invariants: { id: string; rule: string; holds: boolean | null; detail: string }[];
  positions: Record<string, number>;
  outside: { wallets: number; positions: number; owners: { owner: string; positions: number }[] };
}
interface Rows {
  as_of: string; missing?: number;
  rows: { action: string; signature: string; block_time: number | null; signer: string; signer_label: string; position: string | null }[];
}

/** One transaction can emit several events of the same kind (the keeper creates a ladder of series, or expires two
 *  positions, in one transaction). Show it as one row with a count, keeping every position's proof link. */
function groupRows(rows: Rows["rows"]) {
  const out: (Rows["rows"][number] & { n: number; positions: string[] })[] = [];
  for (const r of rows) {
    const g = out.find((x) => x.signature === r.signature && x.action === r.action);
    if (g) { g.n += 1; if (r.position && !g.positions.includes(r.position)) g.positions.push(r.position); }
    else out.push({ ...r, n: 1, positions: r.position ? [r.position] : [] });
  }
  return out;
}

const REAL = [
  "The Tripwire program on Solana devnet; every buy, trigger, claim and expiry on this site is a real devnet transaction.",
  "Prices: the Pyth SOL/USD PriceUpdateV2 account on devnet (Full verification), checked on chain at buy and trigger.",
  "Quotes: the same integer math as the program (parity-tested against all 1,213 reference vectors).",
  "Autopilot: rules, the SPL approval, auto_buy and revoke are real devnet transactions; the program forces the shield's owner to be the rule owner.",
  "Invariants and positions: read live from chain on every load.",
];
const NOT_REAL = [
  "TEST USDC is a devnet token with no value. The vault is funded by the admin.",
  "Volatility (sigma) is a fixed 80% default set by the admin (a trust assumption), not measured: Pyth Benchmarks returned HTTP 404, and the keeper now runs as a scheduled pass that keeps no price history. The keeper checks for touches about once a minute.",
  "Perp inputs and the scenario table are MANUAL estimates, unless read from the visitor's own Phoenix SOL position (mainnet, read-only, public API; badged FROM PHOENIX). Scenario P&L ignores fees and funding.",
  "Triggers: the keeper pass (about once a minute) uses the devnet Pyth push-feed account when its update lies inside the position window. For shields within 1.5% of their strike it also samples signed Hermes prices every 4 s since the previous pass (at most 64 s back) and triggers with any sample that touched; a touch shorter than 4 s can be missed. The Trigger button checks the push feed, then the latest Hermes update only; it does not search older Hermes prices. Anyone can still prove an older in-window touch until expiry + 1 h.",
  "Tripwire pays on a Pyth SOL/USD touch, not on your venue's liquidation event (basis risk). It does not stop liquidation.",
  "Rows signed by the \"keeper test wallet\" are the project's own touch-farm bot, not users.",
  "Autopilot liquidation prices are typed by the user (MANUAL) or read from their Phoenix position and converted to Pyth at the current gap; the rule keeps that number and does not follow later Phoenix changes. The devnet Autopilot demo rule belongs to the project's UI test wallet, not a user.",
  "Unaudited code.",
];

/** lamports -> "0.020" SOL (3 decimals, rounded down; bigint only) */

/** Judge quick start: each step ticks from real devnet state for the connected wallet (read once on connect and
 *  after a faucet drip; never polled): balances and positions through the app's API. */
function QuickStart({ refreshKey }: { refreshKey: number }) {
  const wallet = useWallet();
  const connect = useConnectWallet();
  const pk = wallet.publicKey?.toBase58() ?? null;
  const [funds, setFunds] = useState<Funds | null>(null);
  const [pos, setPos] = useState<PositionRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setFunds(null); setPos(null); setErr(null);
    if (!pk || !wallet.publicKey) return;
    let off = false;
    void (async () => {
      try {
        const f = await readFunds(wallet.publicKey!);
        if (!off) setFunds(f);
      } catch (e) { if (!off) setErr(`Could not read balances from devnet (${(e as Error).message.slice(0, 80)}).`); }
      const r = await api<{ positions: PositionRow[] }>(`/api/positions?owner=${pk}`);
      if (!off) { if (r.ok) setPos(r.data.positions); else setErr(r.error.message); }
    })();
    return () => { off = true; };
  }, [pk, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const funded = !!funds && funds.sol >= MIN_SOL && funds.usdc >= 1_000_000n; // 0.005 SOL for rent + fees, 1 TEST USDC
  const bought = !!pos && pos.length > 0;
  const triggered = !!pos && pos.some((p) => p.status === "Triggered" || p.status === "Claimed");
  const claimed = !!pos && pos.some((p) => p.status === "Claimed");
  const done = [wallet.connected, funded, bought, triggered, claimed];
  const steps: [string, React.ReactNode][] = [
    ["Connect a devnet wallet", wallet.connected ? <>Connected <span className="font-mono">{short(pk!, 4)}</span>.</> : <>Phantom or Solflare set to devnet.<br /><button className="btn-ghost mt-1" onClick={connect}>Connect wallet</button></>],
    ["Get test funds", !wallet.connected ? "Connect first." : !funds ? (err ?? "Reading your balances…") : <>You have {solText(funds.sol)} SOL and {fmt6(funds.usdc)} TEST USDC. {funded ? "" : <a href="#faucet">Use the faucet below</a>}</>],
    ["Buy a shield", <><Link href="/trade">Open /trade</Link>, pick a strike and press Buy. {bought ? `${pos!.length} shield${pos!.length === 1 ? "" : "s"} found.` : ""}</>],
    ["Trigger it after a touch", <>On <Link href={pk ? `/positions?owner=${pk}` : "/positions"}>/positions</Link>, press Trigger once SOL touches the strike (anyone can; relayed by the keeper wallet). Or watch <Link href={`/positions/${dep.autopilot_demo.position}`}>one that did</Link>.</>],
    ["Claim the payout", <>On /positions, press Claim (no oracle account is read). {claimed ? "Done." : ""}</>],
  ];
  return (
    <section className="card space-y-3" aria-labelledby="qs-h">
      <h2 id="qs-h" className="font-bold">Judge quick start</h2>
      <ol className="space-y-2 text-sm" aria-label="Steps; done steps are marked">
        {steps.map(([t, body], i) => (
          <li key={t} className="flex gap-2">
            <span aria-hidden="true" className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs ${done[i] ? "border-up bg-upbg text-up" : "border-edge text-sub"}`}>{done[i] ? "✓" : i + 1}</span>
            <div><span className="font-semibold">{t}</span>{done[i] ? <span className="sr-only"> (done)</span> : null}<div className="text-sub">{body}</div></div>
          </li>
        ))}
      </ol>
      <p className="text-xs text-sub">Ticks come from devnet for the connected wallet: balances and positions read once from chain through the Tripwire server.</p>
    </section>
  );
}

export default function ProofPage() {
  const wallet = useWallet();
  const [fundsKey, setFundsKey] = useState(0);
  // Two requests: the ledger (invariants, counts) is fast; the transaction list is slow when the server is cold.
  const { data: a, error } = usePoll<Ledger>("/api/activity?part=ledger", 30_000);
  const { data: rw, error: rwError } = usePoll<Rows>("/api/activity?part=rows", 30_000);
  const [addr, setAddr] = useState("");
  const [faucet, setFaucet] = useState<{ ok: boolean; text: string; sig?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (wallet.publicKey && !addr) setAddr(wallet.publicKey.toBase58()); }, [wallet.publicKey, addr]);

  async function drip() {
    setBusy(true); setFaucet(null);
    const r = await api<{ signature: string; sent: { sol_lamports: string; test_usdc_base_units: string } }>("/api/faucet", { method: "POST", body: JSON.stringify({ wallet: addr.trim() }) });
    setBusy(false);
    if (!r.ok) { setFaucet({ ok: false, text: r.error.message }); return; }
    const parts = [r.data.sent.sol_lamports !== "0" ? "0.02 devnet SOL" : null, r.data.sent.test_usdc_base_units !== "0" ? "1,000 TEST USDC" : null].filter(Boolean);
    setFaucet({ ok: true, text: `Sent ${parts.join(" and ")}.`, sig: r.data.signature });
    setFundsKey((k) => k + 1); // re-read the quick-start balances once
  }

  return (
    <div className="space-y-4">
      <Disclaimer />
      <h1 className="text-xl font-bold">Proof</h1>
      <QuickStart refreshKey={fundsKey} />

      <section id="faucet" className="card space-y-2">
        <h2 className="font-bold">Faucet (devnet)</h2>
        <p className="text-sm text-sub">Sends 0.02 devnet SOL and 1,000 TEST USDC (no value). Refused if the wallet already holds both.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className="input num" placeholder="Wallet address" value={addr} onChange={(e) => setAddr(e.target.value)} />
          <button className="btn-primary" disabled={busy || addr.trim().length < 32} onClick={drip}>{busy ? "Sending…" : "Get test funds"}</button>
        </div>
        {faucet ? <p className={`text-sm ${faucet.ok ? "text-up" : "text-down"}`}>{faucet.text} {faucet.sig ? <a href={solscanTx(faucet.sig)} target="_blank" rel="noreferrer">Transaction</a> : null}</p> : null}
      </section>

      <section className="card space-y-1 text-sm">
        <h2 className="font-bold">Program</h2>
        <p>Program id <a className="num break-all" href={solscanAccount(a?.program ?? "TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif")} target="_blank" rel="noreferrer">{a?.program ?? "TuCr65jAbv2Jnxtw6C9WnP4ZUvoshZ1iaz25DAvtFif"}</a> (devnet)</p>
        {/* two lines reserved on phones (the counts wrap there) so the ledger arriving does not move the cards below */}
        {!a ? <p className="min-h-[3rem] text-sub sm:min-h-0">Positions on chain: reading devnet…</p> : null}
        {a ? <p className="min-h-[3rem] text-sub sm:min-h-0">Positions on chain: {a.positions.total} ({a.positions.active} active, {a.positions.triggered} triggered, {a.positions.claimed} claimed, {a.positions.expired} expired)</p> : null}
        {a ? (
          <div className="mt-2">
            <p>Outside wallets (owners that are not a project wallet): <b className="num">{a.outside.wallets}</b>, with <b className="num">{a.outside.positions}</b> shield{a.outside.positions === 1 ? "" : "s"}.</p>
            {a.outside.owners.length ? (
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {a.outside.owners.map((o) => <li key={o.owner}><Link className="num" href={`/positions?owner=${o.owner}`}>{short(o.owner)}</Link> <span className="text-sub">×{o.positions}</span></li>)}
              </ul>
            ) : <p className="text-xs text-sub">None yet: every position so far belongs to a project wallet.</p>}
          </div>
        ) : null}
      </section>

      <section className="card">
        <h2 className="font-bold">Proof table (real devnet transactions)</h2>
        <p className="text-xs text-sub">Captured {proofs.captured_at} by <code>scripts/capture_proofs.ts</code>, which reads each transaction back from devnet. CU = compute units used by the Tripwire program. Oracle accounts = Pyth accounts the transaction touched (claims touch none).</p>
        {/* Phones: one card per transaction (a 6-column table clipped "ProofBeforePurchase" at 390 px). */}
        <ul className="mt-2 divide-y divide-line text-sm sm:hidden">
          {proofs.rows.map((r) => (
            <li key={r.signature} className="py-2">
              <div>{r.step}</div>
              <div className="text-xs text-sub">{r.note}</div>
              <div className={`mt-1 [overflow-wrap:anywhere] ${r.result === "ok" ? "text-up" : "font-semibold text-down"}`}>{r.result}</div>
              <dl className="mt-1 grid grid-cols-2 gap-x-2 text-xs">
                <dt className="text-sub">CU</dt><dd className="text-right num">{r.tripwire_compute_units.toLocaleString("en-US")}</dd>
                <dt className="text-sub">Oracle accts</dt><dd className="text-right num">{r.oracle_accounts}</dd>
                <dt className="text-sub">Signed by</dt><dd className="text-right">{r.signer_label}</dd>
                <dt className="text-sub">Signature</dt><dd className="flex items-center justify-end gap-1"><a href={r.explorer} target="_blank" rel="noreferrer">{short(r.signature, 6)}</a><CopyButton text={r.signature} /></dd>
              </dl>
            </li>
          ))}
        </ul>
        <div className="mt-2 hidden overflow-x-auto sm:block">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-sub"><th className="py-1 pr-2">Step</th><th className="pr-2">Result</th><th className="pr-2 text-right">CU</th><th className="pr-2 text-right">Oracle accts</th><th className="pr-2">Signed by</th><th>Signature</th></tr></thead>
            <tbody>
              {proofs.rows.map((r) => (
                <tr key={r.signature} className="border-t border-line align-top">
                  <td className="py-2 pr-2">{r.step}<div className="text-xs text-sub">{r.note}</div></td>
                  <td className={`pr-2 [overflow-wrap:anywhere] ${r.result === "ok" ? "text-up" : "font-semibold text-down"}`}>{r.result}</td>
                  <td className="pr-2 text-right num">{r.tripwire_compute_units.toLocaleString("en-US")}</td>
                  <td className="pr-2 text-right num">{r.oracle_accounts}</td>
                  <td className="pr-2">{r.signer_label}</td>
                  <td className="whitespace-nowrap"><a href={r.explorer} target="_blank" rel="noreferrer">{short(r.signature, 6)}</a> <CopyButton text={r.signature} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {proofs.rows.filter((r) => r.error_log).map((r) => (
          <p key={r.signature} className="mt-2 break-all text-xs"><b>Refused attack log:</b> <code>{r.error_log!.find((l) => l.includes("Error Code"))}</code></p>
        ))}
      </section>

      <section className="card">
        <h2 className="font-bold">Milestones</h2>
        <p className="text-xs text-sub">{milestones.note}</p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <tbody>
              {milestones.rows.map((r) => (
                <tr key={r.signature} className="border-t border-line">
                  <td className="py-2 pr-2">{r.what}<div className="text-xs text-sub sm:hidden">{r.signer}</div></td>
                  <td className="hidden pr-2 text-sub sm:table-cell">{r.signer}</td>
                  <td className="pr-2"><a href={solscanTx(r.signature)} target="_blank" rel="noreferrer">{short(r.signature, 6)}</a></td>
                  <td>{"position" in r && r.position ? <Link href={`/positions/${r.position}`}>proof</Link> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2 className="font-bold">Latest program transactions (live)</h2>
        {rwError && !rw ? <ErrorBox error={rwError} /> : !rw ? <p className="text-sm text-sub">Reading recent transactions from devnet (can take up to a minute on the public RPC)…</p> : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-sub"><th className="py-1 pr-2">Action</th><th className="hidden pr-2 sm:table-cell">Signed by</th><th className="hidden pr-2 sm:table-cell">Time</th><th className="pr-2">Signature</th><th /></tr></thead>
              <tbody>
                {groupRows(rw.rows).map((r) => (
                  <tr key={r.signature + r.action} className="border-t border-line">
                    <td className="py-2 pr-2"><span className="font-mono text-xs">{r.action}</span>{r.n > 1 ? <span className="ml-1 text-xs text-sub" title={`${r.n} ${r.action} events in one transaction`}>×{r.n}</span> : null}
                      <div className="text-xs text-sub sm:hidden">{r.signer_label}{r.signer_label === "user wallet" ? ` ${short(r.signer)}` : ""} · <span className="num">{r.block_time ? utcTime(r.block_time) : "–"}</span></div></td>
                    <td className="hidden pr-2 sm:table-cell">{r.signer_label}{r.signer_label === "user wallet" ? ` ${short(r.signer)}` : ""}</td>
                    <td className="hidden pr-2 num text-sub sm:table-cell">{r.block_time ? utcTime(r.block_time) : "–"}</td>
                    <td className="pr-2"><a href={solscanTx(r.signature)} target="_blank" rel="noreferrer">{short(r.signature, 6)}</a></td>
                    <td>{r.positions.map((p, i) => <span key={p}>{i ? " · " : ""}<Link href={`/positions/${p}`}>{r.positions.length > 1 ? `proof ${i + 1}` : "proof"}</Link></span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rw.missing ? <p className="mt-1 text-xs text-sub">{rw.missing} older transaction{rw.missing === 1 ? "" : "s"} could not be read yet (the public devnet RPC is rate-limiting); retrying every 30 s.</p> : null}
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="font-bold">Invariants (checked live against chain)</h2>
        {error && !a ? <ErrorBox error={error} /> : !a ? <p className="text-sm text-sub">Reading devnet…</p> : (
          <ul className="mt-2 space-y-1 text-sm">
            {a.invariants.map((i) => (
              <li key={i.id}><b>{i.id}</b> {i.rule}: {i.holds === null ? <span className="text-sub">{i.detail}</span> : i.holds ? <span className="text-up">holds ({i.detail})</span> : <span className="font-semibold text-down">VIOLATED ({i.detail})</span>}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2 className="font-bold">Tests</h2>
        <p className="text-xs text-sub">Recorded {tests.recorded_at} at commit {tests.git_head} by <code>{tests.command}</code></p>
        <table className="mt-2 w-full text-sm">
          <tbody>
            {tests.suites.map((s) => (
              <tr key={s.suite} className="border-t border-line"><td className="py-1 pr-2">{s.label}</td><td className="text-right num">{s.passed} passed, {s.failed} failed</td></tr>
            ))}
            <tr className="border-t border-ink font-semibold"><td className="py-1">Total (Rust)</td><td className="text-right num">{tests.total_passed} passed, {tests.total_failed} failed</td></tr>
          </tbody>
        </table>
        <ul className="mt-2 text-xs text-sub">{tests.typescript.map((t) => <li key={t}>{t}</li>)}</ul>
      </section>

      <section id="whats-real" className="grid scroll-mt-28 gap-4 md:grid-cols-2">
        <div className="card"><h2 className="font-bold">What&apos;s real</h2><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{REAL.map((t) => <li key={t}>{t}</li>)}</ul></div>
        <div className="card"><h2 className="font-bold">What&apos;s not (or not yet)</h2><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{NOT_REAL.map((t) => <li key={t}>{t}</li>)}</ul></div>
      </section>
    </div>
  );
}
