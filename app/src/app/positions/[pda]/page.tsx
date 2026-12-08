"use client";
// Proof explorer (ADDENDUM A5): everything needed to check a position by hand, read from devnet.
import Link from "next/link";
import { sideName, utcTime, short, solscanAccount, tusdc, usd } from "@shared/format";
import { Disclaimer, ErrorBox, usePoll } from "@ui/bits";

interface TxRef { signature: string; block_time: number | null; fee_payer: string; fee_payer_label: string; explorer: string }
interface Proof {
  program: string;
  position: { address: string; owner: string; owner_label: string; nonce: string; payout: string; premium_paid: string; fee_paid: string; purchase_ts: string; status: string; trigger_price: string; trigger_publish_ts: string; explorer: string };
  series: { address: string; kind: "Down" | "Up"; strike_1e6: string; created_ts: string; expiry_ts: string; explorer: string };
  grace_secs: number;
  evidence: null | {
    source: string; price: string; conf: string; expo: number; publish_time: string; price_1e6: string;
    window: { purchase_ts: string; expiry_ts: string; inside: boolean };
    touch: { rule: string; holds: boolean | null };
    confidence: { max_bps: number; holds: boolean };
  };
  transactions: Record<"buy" | "trigger" | "claim" | "expire", TxRef | undefined>;
  autopilot: null | { rule: string; agent: string; agent_label: string; total_cost: string };
}

const Check = ({ ok }: { ok: boolean | null }) =>
  ok === null ? <span className="text-sub">n/a</span> : ok ? <span className="font-semibold text-up">✓ holds</span> : <span className="font-semibold text-down">✗ fails</span>;

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-1 border-t border-line py-2 text-sm sm:grid-cols-3"><dt className="text-sub">{k}</dt><dd className="num [overflow-wrap:anywhere] sm:col-span-2">{children}</dd></div>;
}

const oracleNum = (v: string, expo: number) => {
  const n = BigInt(v), d = 10n ** BigInt(-expo);
  return `${n / d}.${(n % d).toString().padStart(-expo, "0")}`;
};


/** Number line of the position's times, read from chain: purchase_ts, the oracle publish_time used (if any),
 *  expiry_ts and the end of the trigger grace period. The verdict is computed from those same fields:
 *  accepted only if purchase_ts < publish_time <= expiry_ts and the price touched the strike. */
function Timeline({ p }: { p: Proof }) {
  const buy = Number(p.position.purchase_ts), exp = Number(p.series.expiry_ts), end = exp + p.grace_secs;
  const pub = p.evidence ? Number(p.evidence.publish_time) : null;
  const now = Math.floor(Date.now() / 1000);
  const lo = Math.min(buy, pub ?? buy), hi = Math.max(end, pub ?? end, Math.min(now, end + (end - buy) / 4));
  const span = hi - lo || 1, pad = span * 0.06;
  const x = (t: number) => `${((t - lo + pad) / (span + 2 * pad)) * 100}%`;
  const inside = pub !== null && buy < pub && pub <= exp;
  const touched = p.evidence?.touch.holds ?? null;
  const verdict = pub === null
    ? (p.position.status === "Active"
        ? { tone: "text-sub", text: `No trigger yet. A Pyth price published after ${utcTime(buy)} and at or before ${utcTime(exp)} that touches the strike can trigger it until ${utcTime(end)}.` }
        : { tone: "text-sub", text: "No oracle evidence was accepted for this position." })
    : inside && touched
      ? { tone: "text-up", text: `Accepted: the price was published ${pub - buy} s after the purchase and ${exp - pub} s before expiry, and it touched the strike.` }
      : { tone: "text-down", text: inside ? "Refused: the price is inside the window but did not touch the strike." : `Refused: the price was published ${pub <= buy ? "at or before the purchase" : "after expiry"}, outside the window.` };
  const marks: [number, string, string][] = [[buy, "bought (purchase_ts)", "bg-brand"], [exp, "expiry_ts", "bg-ink"], [end, `trigger deadline (+${p.grace_secs / 60} min)`, "bg-sub"]];
  if (pub !== null) marks.push([pub, "oracle publish_time", inside ? "bg-up" : "bg-down"]);
  return (
    <section className="card space-y-3" aria-labelledby="tl-h">
      <h2 id="tl-h" className="font-bold">Timeline</h2>
      <div role="img" aria-label={verdict.text} className="relative h-6">
        <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
        <div className="absolute top-1/2 h-3 -translate-y-1/2 rounded-sm bg-upbg" style={{ left: x(buy), width: `calc(${x(exp)} - ${x(buy)})` }} />
        <div className="absolute top-1/2 h-3 -translate-y-1/2 rounded-sm bg-wash" style={{ left: x(exp), width: `calc(${x(end)} - ${x(exp)})` }} />
        {marks.map(([t, , c]) => <div key={`${t}${c}`} className={`absolute top-0 h-6 w-0.5 ${c}`} style={{ left: x(t) }} />)}
        {now >= lo && now <= hi ? <div className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper bg-ink" style={{ left: x(now) }} title="now" /> : null}
      </div>
      <ul aria-hidden="true" className="grid gap-1 text-xs text-sub sm:grid-cols-2">
        {[...marks].sort((a, b) => a[0] - b[0]).map(([t, label, c]) => (
          <li key={label}><span className={`mr-1 inline-block h-2.5 w-0.5 align-middle ${c}`} />{label}: <span className="num text-ink">{utcTime(t)}</span> <span className="num">({t})</span></li>
        ))}
        <li><span className="mr-1 inline-block h-2 w-3 rounded-sm bg-upbg align-middle" />window: purchase_ts &lt; publish_time ≤ expiry_ts</li>
      </ul>
      <p className={`text-sm font-semibold ${verdict.tone}`}>{verdict.text}</p>
    </section>
  );
}

export default function ProofExplorer({ params }: { params: { pda: string } }) {
  const { data: p, error, loading } = usePoll<Proof>(`/api/positions/${params.pda}`, 30_000);
  if (!p) return (
    <div className="space-y-4">
      <Disclaimer />
      {loading ? <p className="text-sub">Reading the position from devnet…</p> : <ErrorBox error={error ?? { message: "Position not found." }} />}
    </div>
  );
  const e = p.evidence;
  const txs = [[p.autopilot ? "Buy (auto_buy by Autopilot)" : "Buy (buy_shield)", p.transactions.buy], ["Trigger (trigger_position)", p.transactions.trigger], ["Claim (claim_payout, no oracle account)", p.transactions.claim], ["Expire (expire_position)", p.transactions.expire]] as const;
  return (
    <div className="space-y-4">
      <Disclaimer />
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-bold">Proof explorer</h1>
        <span className="pill border-ink">{p.position.status}</span>
        <Link className="ml-auto text-sm" href={`/positions?owner=${p.position.owner}`}>All positions of this wallet</Link>
      </div>

      <Timeline p={p} />

      <section className="card">
        <h2 className="font-bold">Position</h2>
        <dl>
          <Row k="Position PDA"><a href={p.position.explorer} target="_blank" rel="noreferrer">{p.position.address}</a></Row>
          <Row k="Owner"><a href={solscanAccount(p.position.owner)} target="_blank" rel="noreferrer">{short(p.position.owner, 6)}</a> · {p.position.owner_label}</Row>
          <Row k="Series"><span className={p.series.kind === "Down" ? "text-down" : "text-up"}>{sideName(p.series.kind)}</span> · strike {usd(BigInt(p.series.strike_1e6), 4)} · <a href={p.series.explorer} target="_blank" rel="noreferrer">{short(p.series.address, 6)}</a></Row>
          <Row k="Payout / cost paid">{tusdc(BigInt(p.position.payout))} / {tusdc(BigInt(p.position.premium_paid) + BigInt(p.position.fee_paid), 6)}</Row>
          <Row k="purchase_ts">{p.position.purchase_ts} ({utcTime(BigInt(p.position.purchase_ts))})</Row>
          <Row k="expiry_ts">{p.series.expiry_ts} ({utcTime(BigInt(p.series.expiry_ts))}) · trigger accepted until expiry + {p.grace_secs / 60} min with an in-window price</Row>
          <Row k="Status">{p.position.status}</Row>
          {p.autopilot ? <Row k="Bought by Autopilot">rule <a href={solscanAccount(p.autopilot.rule)} target="_blank" rel="noreferrer">{short(p.autopilot.rule, 6)}</a> · agent {p.autopilot.agent_label} · cost pulled from the owner via their approval; the agent never owns the position</Row> : null}
        </dl>
      </section>

      <section className="card">
        <h2 className="font-bold">Oracle evidence used by trigger_position</h2>
        {!e ? (
          <p className="mt-2 text-sm text-sub">{p.position.status === "Active" ? "Not triggered yet: no oracle evidence has been accepted for this position." : "No trigger event found for this position."}</p>
        ) : (
          <dl>
            <Row k="Source">{e.source}</Row>
            <Row k="Price">{oracleNum(e.price, e.expo)} (raw {e.price}, expo {e.expo})</Row>
            <Row k="Confidence">± {oracleNum(e.conf, e.expo)} · limit {e.confidence.max_bps / 100}% of price · <Check ok={e.confidence.holds} /></Row>
            <Row k="publish_time">{e.publish_time} ({utcTime(BigInt(e.publish_time))})</Row>
            <Row k="Window">purchase_ts {e.window.purchase_ts} &lt; publish_time {e.publish_time} ≤ expiry_ts {e.window.expiry_ts} · <Check ok={e.window.inside} /></Row>
            <Row k="Touch">{e.touch.rule}: {oracleNum(e.price, e.expo)} vs strike {usd(BigInt(p.series.strike_1e6), 4)} · <Check ok={e.touch.holds} /></Row>
          </dl>
        )}
      </section>

      <section className="card">
        <h2 className="font-bold">Transactions</h2>
        <dl>
          {txs.map(([k, t]) => (
            <Row key={k} k={k}>{t ? <><a href={t.explorer} target="_blank" rel="noreferrer">{short(t.signature, 10)}</a> · signed by {t.fee_payer_label}{t.block_time ? ` · ${utcTime(t.block_time)}` : ""}</> : <span className="text-sub">none</span>}</Row>
          ))}
        </dl>
        <p className="mt-2 text-xs text-sub">Program {p.program}. Read live from devnet; every value can be checked on Solscan.</p>
      </section>
    </div>
  );
}
