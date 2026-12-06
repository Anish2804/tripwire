// Every Tripwire program error mapped to plain English (CLAUDE.md rule 9). Codes come from idl/tripwire.json.
import idl from "../../../idl/tripwire.json";

/** One-line labels for the /trade strike ladder (the full sentence from PLAIN shows on hover and in the ticket).
 *  Kept short so a row never changes height when the live price moves a strike from one state to another. */
export const SHORT: Record<string, string> = {
  StaleOracle: "Price feed stale", OracleConfidenceTooWide: "Price too uncertain", TooCloseToStrike: "Too close to price",
  WrongSideOfStrike: "Already crossed", TooLateToBuy: "Closes in < 10 min", UtilizationCapExceeded: "Vault at its cap",
  Paused: "Paused", Snapshot: "Snapshot",
};

export const PLAIN: Record<string, string> = {
  StaleOracle: "The SOL price feed is too old right now. Wait for the next Pyth update and try again.",
  OracleConfidenceTooWide: "The SOL price is too uncertain right now (Pyth confidence band too wide). Try again shortly.",
  WrongFeed: "That price account is not the SOL/USD feed.",
  NotFullyVerified: "That price update was not fully verified by Pyth, so it cannot be used.",
  SlippageExceeded: "The price moved and the shield now costs more than your maximum. Refresh the quote.",
  UtilizationCapExceeded: "The vault has sold as much protection as it can for now. Try a smaller payout or later.",
  TooCloseToStrike: "SOL is too close to this strike (0.5% minimum, more when the price is over 30 s old). Pick a strike further away, or wait a few seconds for a fresh price.",
  WrongSideOfStrike: "SOL has already crossed this strike, so this shield cannot be sold.",
  TooLateToBuy: "This series ends in less than 10 minutes, so it is closed for new shields.",
  PayoutOutOfRange: "Payout must be between 1 and 1,000 TEST USDC.",
  PositionNotActive: "This shield is no longer active (already triggered, claimed or expired).",
  NotTouched: "The SOL price in this update did not reach the strike.",
  ProofBeforePurchase: "That price was published before the shield was bought, so it cannot trigger it.",
  ProofAfterExpiry: "That price was published after the shield expired, so it cannot trigger it.",
  GraceElapsed: "The one-hour window to trigger after expiry has passed.",
  NotTriggered: "This shield has not been triggered, so there is nothing to claim.",
  NotOwner: "Only the wallet that bought this shield can claim it.",
  InsufficientFreeLiquidity: "The vault does not have enough unlocked TEST USDC for this withdrawal.",
  GraceNotElapsed: "This shield can only be expired one hour after its series ends.",
  Paused: "New shields are paused by the operator. Existing shields still trigger and pay.",
  MathOverflow: "The numbers were out of range. Try a smaller payout.",
  NoDelegation: "Autopilot is not approved to spend your TEST USDC (the approval is missing, revoked or below your maximum cost). Arm the rule again.",
  RuleRevoked: "This Autopilot rule was revoked, so it will not buy.",
  RuleFired: "This Autopilot rule already bought its shield. Arm it again to protect another move.",
  RuleExpired: "This Autopilot rule has expired (or its end time is not in the future).",
  NotInDangerZone: "SOL is not yet close enough to your liquidation price for Autopilot to buy.",
  StrikeOutsideBound: "That strike is beyond your liquidation price, so it would only pay after you were liquidated.",
  FutureOracleTimestamp: "The price update is time-stamped in the future, so it was rejected.",
  InvalidConfig: "That configuration value is not allowed.",
  UnauthorizedAgent: "Only the agent named in the rule can make Autopilot buys.",
  WrongMint: "Wrong token: Tripwire only accepts its devnet TEST USDC.",
  HorizonTooShort: "That shield ends sooner than your rule's minimum protection time.",
  MarketMismatch: "That series belongs to a different market.",
  KindMismatch: "Series direction does not match.",
  NotAdmin: "Only the protocol admin can do this.",
  NotAdminOrKeeper: "Only the admin or the keeper can do this.",
  NonPositivePrice: "The oracle reported a non-positive price, so it was rejected.",
  SeriesMismatch: "That shield belongs to a different series.",
  WrongPriceAccount: "Buys must use the official Pyth SOL/USD price account. Nothing was charged.",
  FeedIdImmutable: "A market's price feed cannot be changed once it exists.",
  ConfidenceTightenedWithOpenPositions: "The price-confidence limit cannot be tightened while shields are open, because that could block payouts.",
  InsufficientFees: "That is more than the fees collected so far.",
};

const BY_CODE = new Map<number, string>((idl as { errors: { code: number; name: string }[] }).errors.map((e) => [e.code, e.name]));
// every IDL error has a plain-English line (checked at import time)
for (const name of BY_CODE.values()) if (!PLAIN[name]) throw new Error(`no plain-English text for ${name}`);

export function explain(nameOrCode: string | number | undefined): { error: string; message: string } | undefined {
  const name = typeof nameOrCode === "number" ? BY_CODE.get(nameOrCode) : nameOrCode;
  return name && PLAIN[name] ? { error: name, message: PLAIN[name] } : undefined;
}

// Non-program failures the UI can hit, in plain English too.
export const PLAIN_OTHER: Record<string, string> = {
  UserRejected: "You cancelled the request in your wallet. Nothing was sent.",
  BlockhashExpired: "The transaction waited too long for your signature and expired. Please try again.",
  InsufficientSol: "Your wallet needs a little devnet SOL for fees and the position account. Use the faucet on /proof.",
  InsufficientTestUsdc: "Your wallet does not hold enough TEST USDC for this shield. Use the faucet on /proof.",
  WalletNotConnected: "Connect Phantom or Solflare first.",
  WalletCannotSign: "This wallet cannot sign transactions here. Try Phantom or Solflare.",
  NetworkError: "Could not reach the Tripwire server. Check your connection and try again.",
  RateLimited: "Solana's public devnet RPC is rate-limiting requests right now. Nothing was sent. Wait a few seconds and try again.",
  ServerError: "The Tripwire server hit an error. Nothing was sent. Please try again in a minute.",
  Snapshot: "Devnet could not be reached; showing a saved snapshot. Buying is disabled.",
};

/** Map any error text (program logs, RPC messages, wallet errors) to a named, plain-English error. */
export function explainText(text: string): { error: string; message: string } {
  const named = text.match(/Error Code: (\w+)\./)?.[1];
  if (named && PLAIN[named]) return { error: named, message: PLAIN[named] };
  const hex = text.match(/custom program error: 0x([0-9a-f]+)/i)?.[1];
  if (hex) { const e = explain(parseInt(hex, 16)); if (e) return e; }
  if (/user rejected|rejected the request|declined/i.test(text)) return { error: "UserRejected", message: PLAIN_OTHER.UserRejected };
  if (/blockhash not found|block height exceeded|expired/i.test(text)) return { error: "BlockhashExpired", message: PLAIN_OTHER.BlockhashExpired };
  if (/insufficient lamports|insufficient funds for rent|Attempt to debit an account but found no record of a prior credit|InvalidAccountForFee|AccountNotFound/i.test(text))
    return { error: "InsufficientSol", message: PLAIN_OTHER.InsufficientSol };
  if (/insufficient funds/i.test(text)) return { error: "InsufficientTestUsdc", message: PLAIN_OTHER.InsufficientTestUsdc };
  if (/429|too many requests|rate limit/i.test(text)) return { error: "RateLimited", message: PLAIN_OTHER.RateLimited };
  if (/^HTTP 5\d\d$/.test(text)) return { error: "ServerError", message: PLAIN_OTHER.ServerError };
  if (/failed to fetch|networkerror/i.test(text)) return { error: "NetworkError", message: PLAIN_OTHER.NetworkError };
  return { error: "Unknown", message: `Something went wrong: ${text.slice(0, 160)}` };
}
