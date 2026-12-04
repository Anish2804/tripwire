// Writes app/data/snapshot.json from LIVE devnet state: the committed SNAPSHOT fallback for the app's read routes.
// Usage: npx tsx scripts/snapshot.ts
import { writeFileSync } from "fs";
import { join } from "path";
import { Connection } from "@solana/web3.js";
import * as c from "./lib/client";
import { readLiveInputs, toJson } from "../app/src/server/inputs";

(async () => {
  c.loadEnv();
  const conn = new Connection(c.requireEnv("RPC_URL"), "confirmed");
  if ((await conn.getGenesisHash()) !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("not devnet");
  const i = await readLiveInputs(conn);
  const out = join(__dirname, "../app/data/snapshot.json");
  writeFileSync(out, toJson({ ...i, mode: "SNAPSHOT" }, 1) + "\n");
  console.log(`snapshot written: ${out} as_of ${i.as_of} series ${i.series.length} spot ${c.fmtUsd(c.pythTo1e6(i.oracle.price, i.oracle.expo))}`);
})();
