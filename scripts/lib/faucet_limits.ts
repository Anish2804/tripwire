// Faucet limits read from chain (D103), so they hold across every server instance without a database (SPEC 14):
//  - per wallet: no second drip within an hour (a transaction in the wallet's history signed by the faucet wallet);
//  - global: at most GLOBAL_PER_MINUTE / GLOBAL_PER_HOUR transactions touching the faucet wallet (caps draining).
// Pure decision function here; the server reads the signatures and passes block times in.
export const WALLET_COOLDOWN_SECS = 3_600;
export const GLOBAL_PER_MINUTE = 5;
export const GLOBAL_PER_HOUR = 30;

export type LimitVerdict = { ok: true } | { ok: false; status: number; error: string; message: string };

/** faucetTxTimes: block times of recent successful transactions touching the faucet wallet.
 *  walletDripTimes: block times of recent transactions to this wallet that the faucet wallet signed. */
export function faucetVerdict(faucetTxTimes: number[], walletDripTimes: number[], nowS: number): LimitVerdict {
  const last = walletDripTimes.filter((t) => nowS - t < WALLET_COOLDOWN_SECS).sort((a, b) => b - a)[0];
  if (last !== undefined) {
    const mins = Math.ceil((WALLET_COOLDOWN_SECS - (nowS - last)) / 60);
    return { ok: false, status: 429, error: "WalletCooldown", message: `This wallet already got test funds in the last hour (one drip per wallet per hour; next in about ${mins} min). If it still holds TEST USDC and a little SOL, you can buy now.` };
  }
  if (faucetTxTimes.filter((t) => nowS - t < 60).length >= GLOBAL_PER_MINUTE)
    return { ok: false, status: 429, error: "FaucetBusy", message: "The faucet is busy right now (a few drips a minute for everyone). Try again in a minute." };
  if (faucetTxTimes.filter((t) => nowS - t < 3_600).length >= GLOBAL_PER_HOUR)
    return { ok: false, status: 429, error: "FaucetHourlyCap", message: "The faucet has reached its hourly limit for everyone. Try again later, or ask the team for test funds." };
  return { ok: true };
}
