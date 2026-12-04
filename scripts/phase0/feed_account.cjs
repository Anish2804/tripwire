// Phase 0: derive the SOL/USD push-feed account and read it from devnet with the real SDK types.
const { Connection, PublicKey } = require("@solana/web3.js");
const r = require("@pythnetwork/pyth-solana-receiver");
const { BorshAccountsCoder } = require("@coral-xyz/anchor");
const FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
(async () => {
  console.log("receiver   ", r.DEFAULT_RECEIVER_PROGRAM_ID.toBase58());
  console.log("push oracle", r.DEFAULT_PUSH_ORACLE_PROGRAM_ID.toBase58());
  console.log("wormhole   ", r.DEFAULT_WORMHOLE_PROGRAM_ID.toBase58());
  console.log("getPriceFeedAccountForProgram src:", r.getPriceFeedAccountForProgram.toString().replace(/\s+/g, " ").slice(0, 400));
  const acct = r.getPriceFeedAccountForProgram(0, "0x" + FEED, r.DEFAULT_PUSH_ORACLE_PROGRAM_ID);
  console.log("SOL/USD shard0 feed account:", acct.toBase58());
  const conn = new Connection(process.env.RPC_URL || "https://api.devnet.solana.com", "confirmed");
  const info = await conn.getAccountInfo(acct);
  if (!info) { console.log("ACCOUNT NOT FOUND on devnet"); return; }
  console.log("owner:", info.owner.toBase58(), "len:", info.data.length);
  const coder = new BorshAccountsCoder(r.pythSolanaReceiverIdl);
  const d = coder.decode("priceUpdateV2", info.data);
  const m = d.priceMessage;
  const now = Math.floor(Date.now() / 1000);
  console.log("verificationLevel:", JSON.stringify(d.verificationLevel));
  console.log("price:", m.price.toString(), "expo:", m.exponent, "conf:", m.conf.toString(),
    "publish_time:", m.publishTime.toString(), "age_s:", now - Number(m.publishTime), "postedSlot:", d.postedSlot.toString());
  console.log("feed id matches:", Buffer.from(m.feedId).toString("hex") === FEED);
})().catch((e) => { console.error("ERR", e); process.exit(1); });
