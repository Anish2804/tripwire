const { Connection, PublicKey } = require("@solana/web3.js");
const conn = new Connection(process.env.RPC_URL || "https://api.devnet.solana.com", "confirmed");
const A = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const seen = []; let maxAge = 0; const end = Date.now() + 180000;
(async function loop() {
  const ai = await conn.getAccountInfo(A); const pt = Number(ai.data.readBigInt64LE(8 + 32 + 1 + 32 + 8 + 8 + 4));
  const age = Math.floor(Date.now() / 1000) - pt; maxAge = Math.max(maxAge, age);
  if (!seen.includes(pt)) seen.push(pt);
  if (Date.now() < end) return setTimeout(loop, 3000);
  const gaps = seen.slice(1).map((t, i) => t - seen[i]);
  console.log("distinct publish_times:", seen.length, "gaps(s):", gaps.join(","), "max observed age(s):", maxAge);
})();
