import { NextResponse } from "next/server";
import { toJson } from "./inputs";

/** JSON response that serialises bigints as strings. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new NextResponse(toJson(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}

/** A server-side failure talking to devnet, in plain English. Rate limits and outages say what happened and that
 *  nothing was sent; anything else keeps a short technical tail for debugging. */
export function devnetTrouble(e: unknown, what: string): { error: string; message: string } {
  const m = (e as Error)?.message ?? String(e);
  if (/429|too many requests|rate limit/i.test(m))
    return { error: "RateLimited", message: `Solana's public devnet RPC is rate-limiting requests right now, so we could not ${what}. Nothing was sent. Wait a few seconds and try again.` };
  if (/fetch failed|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|socket hang up|timeout/i.test(m))
    return { error: "ChainUnavailable", message: `Could not reach Solana devnet right now, so we could not ${what}. Nothing was sent. ${what === "load this from devnet" ? "This page retries on its own; you can also reload in a minute." : "Please try again in a minute."}` };
  return { error: "ServerError", message: `Could not ${what}: ${m.slice(0, 140)}` };
}

export const clientIp = (req: Request) =>
  (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
