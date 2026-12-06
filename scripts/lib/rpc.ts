// RPC failover (audit 2 #5): the app talks to RPC_URL (Helius). If it answers 401/403/429/5xx or cannot be reached
// (quota spent, key revoked, outage), the same JSON-RPC body is sent to the public devnet endpoint instead, and the
// primary is skipped for PRIMARY_COOLDOWN_MS. Both are devnet; the genesis check in app/src/server/cache.ts still runs.
export const PUBLIC_DEVNET_RPC = "https://api.devnet.solana.com";
export const PRIMARY_COOLDOWN_MS = 60_000;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function shouldFailOver(status: number): boolean {
  return status === 401 || status === 403 || status === 429 || status >= 500;
}

export interface FailoverState { primaryDownUntil: number; failovers: number; lastReason: string | null }

/** A fetch for web3.js `Connection({ fetch })`. `base` is injectable for tests. */
export function failoverFetch(fallbackUrl: string = PUBLIC_DEVNET_RPC, base: Fetch = (u, i) => fetch(u, i),
  clock: () => number = Date.now): { fetch: Fetch; state: FailoverState } {
  const state: FailoverState = { primaryDownUntil: 0, failovers: 0, lastReason: null };
  const viaFallback = (init?: RequestInit) => base(fallbackUrl, init);
  const f: Fetch = async (url, init) => {
    if (url === fallbackUrl) return base(url, init);
    if (clock() < state.primaryDownUntil) return viaFallback(init);
    let reason: string;
    try {
      const r = await base(url, init);
      if (!shouldFailOver(r.status)) return r;
      reason = `HTTP ${r.status}`;
    } catch (e) { reason = (e as Error).message.slice(0, 80); }
    state.primaryDownUntil = clock() + PRIMARY_COOLDOWN_MS;
    state.failovers += 1;
    state.lastReason = reason;
    console.warn(JSON.stringify({ mod: "rpc", event: "failover", reason, fallback: fallbackUrl }));
    return viaFallback(init);
  };
  return { fetch: f, state };
}
