// Every Tripwire program error mapped to plain English (CLAUDE.md rule 9). Codes come from idl/tripwire.json.
import idl from "../../../idl/tripwire.json";

export const PLAIN: Record<string, string> = {
  StaleOracle: "The SOL price feed is too old right now. Wait for the next Pyth update and try again.",
  OracleConfidenceTooWide: "The SOL price is too uncertain right now (Pyth confidence band too wide). Try again shortly.",
  WrongFeed: "That price account is not the SOL/USD feed.",
  NotFullyVerified: "That price update was not fully verified by Pyth, so it cannot be used.",
  SlippageExceeded: "The price moved and the shield now costs more than your maximum. Refresh the quote.",
  UtilizationCapExceeded: "The vault has sold as much protection as it can for now. Try a smaller payout or later.",
  TooCloseToStrike: "SOL is within 0.5% of this strike. Pick a strike further away.",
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
  NoDelegation: "Token delegation is missing or wrong (not used in this version).",
  RuleRevoked: "This rule was revoked (not used in this version).",
  RuleFired: "This rule already fired (not used in this version).",
  RuleExpired: "This rule expired (not used in this version).",
  NotInDangerZone: "SOL is not in the danger zone (not used in this version).",
  StrikeOutsideBound: "Strike is outside the rule bound (not used in this version).",
  FutureOracleTimestamp: "The price update is time-stamped in the future, so it was rejected.",
  InvalidConfig: "That configuration value is not allowed.",
  UnauthorizedAgent: "This signer is not the authorised agent (not used in this version).",
  WrongMint: "Wrong token: Tripwire only accepts its devnet TEST USDC.",
  HorizonTooShort: "That expiry is too soon.",
  MarketMismatch: "That series belongs to a different market.",
  KindMismatch: "Series direction does not match.",
  NotAdmin: "Only the protocol admin can do this.",
  NotAdminOrKeeper: "Only the admin or the keeper can do this.",
  NonPositivePrice: "The oracle reported a non-positive price, so it was rejected.",
  SeriesMismatch: "That shield belongs to a different series.",
};

const BY_CODE = new Map<number, string>((idl as { errors: { code: number; name: string }[] }).errors.map((e) => [e.code, e.name]));
// every IDL error has a plain-English line (checked at import time)
for (const name of BY_CODE.values()) if (!PLAIN[name]) throw new Error(`no plain-English text for ${name}`);

export function explain(nameOrCode: string | number | undefined): { error: string; message: string } | undefined {
  const name = typeof nameOrCode === "number" ? BY_CODE.get(nameOrCode) : nameOrCode;
  return name && PLAIN[name] ? { error: name, message: PLAIN[name] } : undefined;
}
