// DEVNET ONLY. Seeds Tripwire: TEST USDC mint (NOT real USDC), vault init + funding, SOL/USD market,
// and the strike ladder from SPEC "PRODUCT RULES". Idempotent for mint/vault/market; every run creates
// a fresh ladder (the keeper will maintain it later). Writes deployments/devnet.json (public data only).
//
// Usage: npx tsx scripts/seed_devnet.ts [--resume-from <series_id>]
//   --resume-from: continue an interrupted ladder whose first series id was <series_id>; series that already
//   exist on chain are adopted (in ladder order) instead of re-created.
import { existsSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import {
  Connection, Keypair, PublicKey, SendTransactionError, SystemProgram, Transaction, TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeMint2Instruction, getMinimumBalanceForRentExemptMint,
  getOrCreateAssociatedTokenAccount, mintTo,
} from "@solana/spl-token";
import * as c from "./lib/client";

c.loadEnv();
const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const GENESIS_DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const OUT = join(__dirname, "../deployments/devnet.json");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TX_GAP_MS = 1_200; // public devnet RPC rate limits (429) bursts

const VAULT_FUND = 50_000n * c.USDC; // TEST USDC
const ADMIN_MINT = 100_000n * c.USDC;
const FAUCET_MINT = 1_000_000n * c.USDC;
const FARM_MINT = 1_000n * c.USDC;
const SIGMA_BPS = 8_000; // fixed default (A20: Benchmarks returned 404)
const MAX_CONF_BPS = 100;

/** SPEC "PRODUCT RULES" strike ladder: percent from spot, Down below and Up above. */
const LADDER: { label: string; secs: number; pcts: number[] }[] = [
  { label: "1h", secs: 3_600, pcts: [60, 100] }, // bps: 0.6%, 1%
  { label: "8h", secs: 8 * 3_600, pcts: [100, 300, 500] },
  { label: "24h", secs: 86_400, pcts: [300, 500, 900, 1_200] },
  { label: "7d", secs: 7 * 86_400, pcts: [500, 900, 1_200] },
];

type Record_ = Record<string, unknown> & { signatures: Record<string, string>; series: unknown[] };

async function send(conn: Connection, label: string, ixs: TransactionInstruction[], signers: Keypair[], rec: Record_) {
  try {
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(...ixs), signers, { commitment: "confirmed" });
    console.log(`  ${label}: ${sig}`);
    rec.signatures[label] = sig;
    writeFileSync(OUT, JSON.stringify(rec, null, 2) + "\n"); // persist progress
    await pause(TX_GAP_MS);
    return sig;
  } catch (e) {
    if (e instanceof SendTransactionError) console.error(`  ${label} FAILED`, await e.getLogs(conn).catch(() => e.logs));
    throw e;
  }
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const genesis = await conn.getGenesisHash();
  if (genesis !== GENESIS_DEVNET) throw new Error(`refusing to run: RPC is not devnet (genesis ${genesis})`);

  const admin = c.loadKeypair(c.requireEnv("ADMIN_KEYPAIR_PATH"));
  const keeper = c.loadKeypair(c.requireEnv("KEEPER_KEYPAIR_PATH"));
  const farm = c.loadKeypair(c.requireEnv("FARM_KEYPAIR_PATH"));
  const faucet = c.loadKeypair(c.requireEnv("FAUCET_KEYPAIR_PATH"));
  const mintKp = c.loadKeypair(process.env.TEST_USDC_MINT_KEYPAIR_PATH ?? "~/keys/test-usdc-mint.json");

  const rec: Record_ = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { signatures: {}, series: [] };
  rec.signatures ??= {};
  rec.series = [];
  Object.assign(rec, {
    cluster: "devnet",
    program_id: c.PROGRAM_ID.toBase58(),
    admin: admin.publicKey.toBase58(),
    keeper: keeper.publicKey.toBase58(),
    farm_keeper_test_wallet: farm.publicKey.toBase58(),
    faucet: faucet.publicKey.toBase58(),
    test_usdc_mint: mintKp.publicKey.toBase58(),
    test_usdc_note: "TEST USDC on devnet, minted by the Tripwire admin. Not real USDC. No value.",
    vault_state: c.vaultPda().toBase58(),
    vault_token: c.vaultTokenPda().toBase58(),
    fee_token: c.feeTokenPda().toBase58(),
    pyth_receiver: c.PYTH_RECEIVER_ID.toBase58(),
    sol_usd_feed_id: "0x" + c.SOL_USD_FEED_HEX,
    sol_usd_push_feed_account: c.SOL_USD_PUSH_FEED.toBase58(),
  });
  console.log(`program ${c.PROGRAM_ID.toBase58()}  admin ${admin.publicKey.toBase58()}`);

  // 1. TEST USDC mint (vanity TEST... address), 6 decimals, mint authority = admin.
  const mint = mintKp.publicKey;
  if (!(await conn.getAccountInfo(mint))) {
    console.log("creating TEST USDC mint", mint.toBase58());
    const lamports = await getMinimumBalanceForRentExemptMint(conn);
    await send(conn, "create_test_usdc_mint", [
      SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint, lamports, space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
      createInitializeMint2Instruction(mint, 6, admin.publicKey, null),
    ], [admin, mintKp], rec);
    const adminAta = await getOrCreateAssociatedTokenAccount(conn, admin, mint, admin.publicKey);
    rec.signatures.mint_admin = await mintTo(conn, admin, mint, adminAta.address, admin, ADMIN_MINT);
    const faucetAta = await getOrCreateAssociatedTokenAccount(conn, admin, mint, faucet.publicKey);
    rec.signatures.mint_faucet = await mintTo(conn, admin, mint, faucetAta.address, admin, FAUCET_MINT);
    const farmAta = await getOrCreateAssociatedTokenAccount(conn, admin, mint, farm.publicKey);
    rec.signatures.mint_farm = await mintTo(conn, admin, mint, farmAta.address, admin, FARM_MINT);
    console.log(`  minted TEST USDC: admin ${ADMIN_MINT / c.USDC}, faucet ${FAUCET_MINT / c.USDC}, farm ${FARM_MINT / c.USDC}`);
  } else {
    console.log("TEST USDC mint exists", mint.toBase58());
  }
  const adminAta = await getOrCreateAssociatedTokenAccount(conn, admin, mint, admin.publicKey);

  // 2. init_vault (admin must be the program's upgrade authority).
  const vault = await c.fetchDecoded<c.VaultState>(conn, "VaultState", c.vaultPda());
  if (!vault) {
    console.log("init_vault");
    await send(conn, "init_vault", [c.ix("init_vault", {
      admin: admin.publicKey, program: c.PROGRAM_ID, program_data: c.programDataPda(), usdc_mint: mint,
      vault_state: c.vaultPda(), vault_token: c.vaultTokenPda(), fee_token: c.feeTokenPda(),
    }, { keeper: keeper.publicKey })], [admin], rec);
  } else {
    if (!vault.usdc_mint.equals(mint)) throw new Error("vault exists with a different mint");
    console.log("vault exists");
  }

  // 3. fund_vault up to VAULT_FUND.
  const vaultBal = BigInt((await conn.getTokenAccountBalance(c.vaultTokenPda())).value.amount);
  if (vaultBal < VAULT_FUND) {
    const amount = VAULT_FUND - vaultBal;
    console.log(`fund_vault ${amount / c.USDC} TEST USDC`);
    await send(conn, "fund_vault", [c.ix("fund_vault", {
      admin: admin.publicKey, vault_state: c.vaultPda(), usdc_mint: mint, vault_token: c.vaultTokenPda(), admin_token: adminAta.address,
    }, { amount })], [admin], rec);
  }

  // 4. upsert SOL/USD market.
  const market = c.marketPda("SOL/USD");
  console.log("upsert_market SOL/USD");
  await send(conn, "upsert_market", [c.ix("upsert_market", {
    admin: admin.publicKey, vault_state: c.vaultPda(), market,
  }, { symbol: "SOL/USD", pyth_feed_id: Buffer.from(c.SOL_USD_FEED_HEX, "hex"), sigma_bps: SIGMA_BPS, max_conf_bps: MAX_CONF_BPS })], [admin], rec);
  rec.market = market.toBase58();

  // 5. strike ladder around the live Pyth spot (devnet push feed), created by the keeper wallet.
  const px = await c.readPushFeed(conn);
  if (!px.full || px.feedIdHex !== c.SOL_USD_FEED_HEX) throw new Error("push feed is not a Full SOL/USD update");
  const spot = c.pythTo1e6(px.price, px.expo);
  const now = BigInt(Math.floor(Date.now() / 1000));
  console.log(`ladder around live Pyth spot ${c.fmtUsd(spot)} (publish_time ${px.publishTime}, age ${now - px.publishTime}s)`);
  rec.ladder_spot_1e6 = spot.toString();
  rec.ladder_spot_publish_time = px.publishTime.toString();
  const CENT = 10_000n;
  const onChainCount = (await c.fetchDecoded<c.Market>(conn, "Market", market))!.series_count;
  const ri = process.argv.indexOf("--resume-from");
  const start = ri > 0 ? BigInt(process.argv[ri + 1]) : onChainCount;
  if (start > onChainCount) throw new Error(`--resume-from ${start} > series_count ${onChainCount}`);
  rec.ladder_start_id = start.toString();
  let id = start;
  for (const tier of LADDER) {
    const expiry = now + BigInt(tier.secs);
    for (const bps of tier.pcts) {
      for (const kind of ["Down", "Up"] as const) {
        const label = `${tier.label} ${kind} ${(bps / 100).toFixed(1)}%`;
        const series = c.seriesPda(market, id);
        if (id < onChainCount) {
          // adopt a series created by the interrupted run (same ladder order)
          const s = (await c.fetchDecoded<c.Series>(conn, "Series", series))!;
          if (s.kind !== kind) throw new Error(`resume mismatch at id ${id}: on-chain ${s.kind}, ladder ${kind}`);
          const sigs = await conn.getSignaturesForAddress(series, { limit: 1 });
          console.log(`  adopted ${label}: series ${id} strike ${c.fmtUsd(s.strike)} (created ${sigs[0]?.signature})`);
          rec.series.push({ label, id: id.toString(), series: series.toBase58(), kind, strike_1e6: s.strike.toString(), expiry_ts: s.expiry_ts.toString(), signature: sigs[0]?.signature, adopted_on_resume: true });
          await pause(TX_GAP_MS);
        } else {
          const raw = kind === "Down" ? spot * (10_000n - BigInt(bps)) / 10_000n : spot * (10_000n + BigInt(bps)) / 10_000n;
          const strike = ((raw + CENT / 2n) / CENT) * CENT; // nearest cent
          const sig = await send(conn, `create_series ${label}`, [c.ix("create_series", {
            authority: keeper.publicKey, vault_state: c.vaultPda(), market, series,
          }, { series_id: id, kind, strike, expiry_ts: expiry })], [keeper], rec);
          delete rec.signatures[`create_series ${label}`];
          rec.series.push({ label, id: id.toString(), series: series.toBase58(), kind, strike_1e6: strike.toString(), expiry_ts: expiry.toString(), signature: sig });
          writeFileSync(OUT, JSON.stringify(rec, null, 2) + "\n");
        }
        id += 1n;
      }
    }
  }

  const v = (await c.fetchDecoded<c.VaultState>(conn, "VaultState", c.vaultPda()))!;
  const bal = (await conn.getTokenAccountBalance(c.vaultTokenPda())).value.uiAmountString;
  console.log(`vault: admin ${v.admin.toBase58()} keeper ${v.keeper.toBase58()} mint ${v.usdc_mint.toBase58()}`);
  console.log(`vault balance ${bal} TEST USDC, locked ${v.locked_usdc}, fee_bps ${v.fee_bps}, max_util ${v.max_util_bps}, buy_max_age ${v.buy_max_age_secs}s, paused ${v.paused}`);
  rec.seeded_at = new Date().toISOString();
  writeFileSync(OUT, JSON.stringify(rec, null, 2) + "\n");
  console.log(`wrote ${OUT} (${rec.series.length} series)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
