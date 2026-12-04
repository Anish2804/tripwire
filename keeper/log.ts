// Structured JSON logs (one object per line on stdout) and the heartbeat (ADDENDUM A6).
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

export const STATE_DIR = join(__dirname, "state");
export const HEARTBEAT_PATH = join(STATE_DIR, "heartbeat.json");
mkdirSync(STATE_DIR, { recursive: true });

const json = (o: unknown) => JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v));

export function log(level: "info" | "warn" | "error", mod: string, msg: string, extra: Record<string, unknown> = {}) {
  process.stdout.write(json({ ts: new Date().toISOString(), level, mod, msg, ...extra }) + "\n");
}

export interface Heartbeat {
  service: "tripwire-keeper";
  pid: number;
  started_at: string;
  updated_at: string;
  last_loop: Record<string, string>;
  last_tx: { kind: string; signature: string; at: string } | null;
  last_error: { mod: string; message: string; at: string } | null;
  counters: Record<string, number>;
  oracle: { price_1e6: string; publish_time: string; age_s: number; source: string } | null;
  sigma: Record<string, unknown> | null;
  farm: { wallet: string; label: "keeper test wallet" } | null;
}

export const hb: Heartbeat = {
  service: "tripwire-keeper", pid: process.pid, started_at: new Date().toISOString(), updated_at: "",
  last_loop: {}, last_tx: null, last_error: null, counters: {}, oracle: null, sigma: null, farm: null,
};

export function loopDone(name: string) { hb.last_loop[name] = new Date().toISOString(); }
export function count(name: string, n = 1) { hb.counters[name] = (hb.counters[name] ?? 0) + n; }
export function txDone(kind: string, signature: string) {
  hb.last_tx = { kind, signature, at: new Date().toISOString() };
  count(`tx_${kind}`);
  log("info", "tx", kind, { signature });
}
export function errored(mod: string, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  hb.last_error = { mod, message: message.slice(0, 300), at: new Date().toISOString() };
  count("errors");
  log("error", mod, message.slice(0, 500), (e as { logs?: string[] })?.logs ? { logs: (e as { logs: string[] }).logs.slice(-6) } : {});
}
export function flushHeartbeat() {
  hb.updated_at = new Date().toISOString();
  writeFileSync(HEARTBEAT_PATH, json(hb, ) + "\n");
}
export const heartbeatJson = () => json({ ...hb, updated_at: new Date().toISOString() });
