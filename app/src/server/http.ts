import { NextResponse } from "next/server";
import { toJson } from "./inputs";

/** JSON response that serialises bigints as strings. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new NextResponse(toJson(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}

export const clientIp = (req: Request) =>
  (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
