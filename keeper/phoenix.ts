// Phoenix (SPEC optional, 30-minute time-box, Phase 4): UNAVAILABLE.
// Probe run 2026-12-04 17:51-17:52 UTC with @ellipsis-labs/phoenix-sdk 2.0.3 (read-only, not added to the repo):
//   mainnet-beta SOL/USDC 4DoNfFBfF7UokCC2FQzriy7yHK6DY6NVdYpuekQ5pRgg: best bid 60.03, best ask 133.822
//     (spread > 100% around the ~$64 Pyth price: the book is effectively empty; its "mid" would be fake data)
//   devnet SOL/USDC CS2H8nbAVVEUHWPF5extCSymqheQdkd4d7thik6eet9N: 0 bids, 1 ask
//   The SDK is Phoenix spot (order book); it exposes no perp position/mark API.
// Decision: no Phoenix mark. Perp inputs in the app are typed by the user and labelled MANUAL.
import { hb } from "./log";

export const PHOENIX_STATUS = {
  available: false,
  reason: "Phoenix SOL/USDC book has no usable mark (mainnet spread >100%, devnet no bids); SDK has no perp API",
  probed_at: "2026-12-04T17:52:12Z",
  perp_inputs: "MANUAL",
} as const;

export async function phoenixTick() {
  (hb as unknown as Record<string, unknown>).phoenix = PHOENIX_STATUS;
}
