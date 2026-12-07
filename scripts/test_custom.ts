// Custom-strike rule tests (scripts/lib/custom.ts): parsing, side, 0.5% buffer, 15% cap, cents, time left, expiry tag.
import { checkCustom, customExpiry, customRange, duplicatesLadder, isCustomOf, parseStrikeUsd } from "./lib/custom";
import { latestGroups } from "./lib/ladder";
import type { SeriesRow } from "./lib/chain";
import { PublicKey } from "@solana/web3.js";

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  const w = JSON.stringify(want, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  if (g !== w) { fails++; console.error(`FAIL ${name}: got ${g} want ${w}`); }
};
const err = (r: ReturnType<typeof checkCustom>) => (r.ok ? "ok" : r.error);

eq("parse 57.25", parseStrikeUsd("57.25"), 57_250_000n);
eq("parse $57", parseStrikeUsd("$57"), 57_000_000n);
eq("parse 57.5", parseStrikeUsd("57.5"), 57_500_000n);
eq("parse 3 decimals", parseStrikeUsd("57.255"), null);
eq("parse junk", parseStrikeUsd("abc"), null);
eq("parse negative", parseStrikeUsd("-5"), null);

const spot = 60_000_000n, now = 1_000n, batch = now + 3_600n;
eq("down ok 1%", err(checkCustom("Down", 59_400_000n, spot, batch, now)), "ok");
eq("up ok 1%", err(checkCustom("Up", 60_600_000n, spot, batch, now)), "ok");
eq("down exactly 0.5%", err(checkCustom("Down", 59_700_000n, spot, batch, now)), "ok");
eq("down 0.4%", err(checkCustom("Down", 59_760_000n, spot, batch, now)), "TooCloseToStrike");
eq("down above spot", err(checkCustom("Down", 60_100_000n, spot, batch, now)), "WrongSideOfStrike");
eq("up below spot", err(checkCustom("Up", 59_000_000n, spot, batch, now)), "WrongSideOfStrike");
eq("down exactly 15%", err(checkCustom("Down", 51_000_000n, spot, batch, now)), "ok");
eq("down 15.01%", err(checkCustom("Down", 50_990_000n, spot, batch, now)), "TooFar");
eq("up 20%", err(checkCustom("Up", 72_000_000n, spot, batch, now)), "TooFar");
eq("not cents", err(checkCustom("Down", 59_400_001n, spot, batch, now)), "BadStrike");
eq("too late", err(checkCustom("Down", 59_400_000n, spot, now + 900n, now)), "TooLateToBuy");
eq("just in time", err(checkCustom("Down", 59_400_000n, spot, now + 901n, now)), "ok");

eq("custom expiry", customExpiry(batch), batch - 1n);
eq("isCustomOf", [isCustomOf(batch - 1n, batch), isCustomOf(batch, batch), isCustomOf(batch - 2n, batch)], [true, false, false]);

// A custom series created right after its batch must not become "the newest 1h batch" or move the ladder centre.
const k = (n: number) => new PublicKey(new Uint8Array(32).fill(n));
const row = (id: number, kind: "Down" | "Up", strike: bigint, created: bigint, expiry: bigint): SeriesRow =>
  ({ key: k(id), market: k(99), series_id: BigInt(id), kind, strike, created_ts: created, expiry_ts: expiry } as SeriesRow);
const ladder = [row(1, "Down", 59_640_000n, now, batch), row(2, "Up", 60_360_000n, now, batch), row(3, "Down", 59_400_000n, now, batch), row(4, "Up", 60_600_000n, now, batch)];
const custom = row(5, "Down", 59_700_000n, now + 60n, customExpiry(batch));
const g = latestGroups([...ladder, custom]).get("1h")!;
eq("custom not in newest batch", g.map((s) => Number(s.series_id)).sort(), [1, 2, 3, 4]);

// The range shown on /trade is exactly what the server accepts: both bounds accepted, one cent beyond refused.
{
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
  for (let i = 0; i < 5000; i++) {
    const sp = 10_000_000n + BigInt(rnd() % 300_000_000);
    for (const kind of ["Down", "Up"] as const) {
      const { lo, hi } = customRange(kind, sp);
      const ok = (x: bigint) => checkCustom(kind, x, sp, 10_000n, 0n).ok;
      if (!ok(lo) || !ok(hi) || ok(lo - 10_000n) || ok(hi + 10_000n)) { fails++; console.error("FAIL range", kind, sp, lo, hi); break; }
    }
  }
}

// duplicate ladder batch (same side and strike, 1 s earlier) is not listed as custom
{
  const ladder = [{ kind: "Down", strike: 61_080_000n }, { kind: "Up", strike: 62_320_000n }];
  eq("dup: same side+strike", duplicatesLadder({ kind: "Down", strike: 61_080_000n }, ladder), true);
  eq("dup: other side", duplicatesLadder({ kind: "Up", strike: 61_080_000n }, ladder), false);
  eq("dup: other strike (a real custom)", duplicatesLadder({ kind: "Down", strike: 60_500_000n }, ladder), false);
  eq("dup: one cent off", duplicatesLadder({ kind: "Up", strike: 62_330_000n }, ladder), false);
}

if (fails) { console.error(`custom strikes: ${fails} failed`); process.exit(1); }
console.log("custom strikes OK: parsing, side and 0.5% buffer, 15% cap, cents, 15-min horizon, shown range = accepted range (5,000 random prices), expiry tag keeps the ladder batch intact, a duplicate ladder batch is not listed as custom");
