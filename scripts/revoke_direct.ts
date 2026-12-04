// Same transaction as the /guard Revoke button (app/src/ui/revoke.ts): [revoke_rule, SPL Revoke], signed by the
// owner and sent straight to the public devnet RPC. No Tripwire server or keeper is involved.
// Usage: npx tsx scripts/revoke_direct.ts <owner keypair.json>
import { Connection, PublicKey, sendAndConfirmTransaction, Transaction } from "@solana/web3.js";
import { createRevokeInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as c from "./lib/client";
import dep from "../deployments/devnet.json";

(async () => {
  const owner = c.loadKeypair(process.argv[2]);
  const conn = new Connection("https://api.devnet.solana.com", "confirmed");
  const ata = getAssociatedTokenAddressSync(new PublicKey(dep.test_usdc_mint), owner.publicKey);
  const tx = new Transaction().add(
    c.ix("revoke_rule", { owner: owner.publicKey, rule: c.rulePda(owner.publicKey) }),
    createRevokeInstruction(ata, owner.publicKey),
  );
  const sig = await sendAndConfirmTransaction(conn, tx, [owner], { commitment: "confirmed" });
  console.log(JSON.stringify({ signature: sig, explorer: c.solscanTx(sig), rpc: "api.devnet.solana.com" }));
})().catch((e) => { console.error(e.message); process.exit(1); });
