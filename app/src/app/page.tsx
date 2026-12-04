// Phase 4 scaffold page: real devnet data from the same builders as /api/markets. The full UI comes later.
import { getInputs } from "@server/cache";
import { buildMarkets, DISCLAIMER } from "@server/markets";

export const dynamic = "force-dynamic";

export default async function Home() {
  const { inputs } = await getInputs();
  const m = buildMarkets(inputs);
  return (
    <main>
      <h1>Tripwire</h1>
      <p className="muted">Fixed-payout touch protection on SOL/USD · {m.mode} · as of {m.as_of}</p>
      <p className="disclaimer">{DISCLAIMER}</p>
      <p>SOL/USD {m.oracle.spot.display} (Pyth, {m.oracle.age_seconds}s old) · {m.breaker.message}</p>
      <p className="muted">Vault {m.vault.balance.display} · locked {m.vault.locked.display} · utilisation {m.vault.utilisation}</p>
      {m.tiers.filter((t) => t.available).map((t) => (
        <section key={t.tier}>
          <h2>{t.tier} · expires {t.expiry_iso}</h2>
          <table>
            <thead><tr><th>Shield</th><th>Strike</th><th>Touch prob.</th><th>Cost per 100 TEST USDC payout</th></tr></thead>
            <tbody>
              {t.series.map((s) => (
                <tr key={s.address}>
                  <td>{s.kind} {s.ladder_pct}</td>
                  <td>{s.strike.display}</td>
                  <td>{s.indicative.quote?.touch_probability ?? "–"}</td>
                  <td>{s.indicative.buyable ? s.indicative.quote?.total.display : s.indicative.refusal?.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <p className="muted">API: <code>/api/markets</code> · <code>/api/quote</code> · <code>/api/health</code> · <code>POST /api/faucet</code> · <code>POST /api/hermes/update</code></p>
    </main>
  );
}
