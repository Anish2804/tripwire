"use client";
// Proof explorer (ADDENDUM A5): everything needed to check a position by hand, read from devnet.
import Link from "next/link";
import { localTime, short, solscanAccount, tusdc, usd } from "@shared/format";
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

      <section className="card">
        <h2 className="font-bold">Position</h2>
        <dl>
          <Row k="Position PDA"><a href={p.position.explorer} target="_blank" rel="noreferrer">{p.position.address}</a></Row>
          <Row k="Owner"><a href={solscanAccount(p.position.owner)} target="_blank" rel="noreferrer">{short(p.position.owner, 6)}</a> · {p.position.owner_label}</Row>
          <Row k="Series"><span className={p.series.kind === "Down" ? "text-down" : "text-up"}>{p.series.kind}</span> · strike {usd(BigInt(p.series.strike_1e6), 4)} · <a href={p.series.explorer} target="_blank" rel="noreferrer">{short(p.series.address, 6)}</a></Row>
          <Row k="Payout / paid">{tusdc(BigInt(p.position.payout))} / {tusdc(BigInt(p.position.premium_paid) + BigInt(p.position.fee_paid), 6)}</Row>
          <Row k="purchase_ts">{p.position.purchase_ts} ({localTime(BigInt(p.position.purchase_ts))})</Row>
          <Row k="expiry_ts">{p.series.expiry_ts} ({localTime(BigInt(p.series.expiry_ts))}) · trigger accepted until expiry + {p.grace_secs / 60} min with an in-window price</Row>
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
            <Row k="publish_time">{e.publish_time} ({localTime(BigInt(e.publish_time))})</Row>
            <Row k="Window">purchase_ts {e.window.purchase_ts} &lt; publish_time {e.publish_time} ≤ expiry_ts {e.window.expiry_ts} · <Check ok={e.window.inside} /></Row>
            <Row k="Touch">{e.touch.rule}: {oracleNum(e.price, e.expo)} vs strike {usd(BigInt(p.series.strike_1e6), 4)} · <Check ok={e.touch.holds} /></Row>
          </dl>
        )}
      </section>

      <section className="card">
        <h2 className="font-bold">Transactions</h2>
        <dl>
          {txs.map(([k, t]) => (
            <Row key={k} k={k}>{t ? <><a href={t.explorer} target="_blank" rel="noreferrer">{short(t.signature, 10)}</a> · signed by {t.fee_payer_label}{t.block_time ? ` · ${localTime(t.block_time)}` : ""}</> : <span className="text-sub">none</span>}</Row>
          ))}
        </dl>
        <p className="mt-2 text-xs text-sub">Program {p.program}. Read live from devnet; every value can be checked on Solscan.</p>
      </section>
    </div>
  );
}
