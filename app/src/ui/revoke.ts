"use client";
// Revoke built entirely in the browser: [revoke_rule, SPL Revoke] signed and sent by the wallet straight to the
// public devnet RPC. No Tripwire server is involved, so it works even if our servers are offline.
import { PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createRevokeInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Connection } from "@solana/web3.js";
import type { WalletContextState } from "@solana/wallet-adapter-react";
import idl from "../../../idl/tripwire.json";
import dep from "../../../deployments/devnet.json";
import { explainText, PLAIN_OTHER } from "@shared/errors";

const PROGRAM = new PublicKey(idl.address);
const REVOKE_DISC = Uint8Array.from((idl.instructions as { name: string; discriminator: number[] }[]).find((i) => i.name === "revoke_rule")!.discriminator);

export const rulePda = (owner: PublicKey) => PublicKey.findProgramAddressSync([new TextEncoder().encode("rule"), owner.toBytes()], PROGRAM)[0];

/** `hasRule`: include revoke_rule (false when only a leftover SPL approval exists and no rule account). */
export async function revokeInBrowser(wallet: WalletContextState, connection: Connection, hasRule: boolean, onStep: (s: string) => void):
  Promise<{ ok: true; signature: string } | { ok: false; error: { error: string; message: string } }> {
  const owner = wallet.publicKey;
  if (!owner) return { ok: false, error: { error: "WalletNotConnected", message: PLAIN_OTHER.WalletNotConnected } };
  const ata = getAssociatedTokenAddressSync(new PublicKey(dep.test_usdc_mint), owner);
  const tx = new Transaction();
  if (hasRule) tx.add(new TransactionInstruction({
    programId: PROGRAM,
    keys: [{ pubkey: owner, isSigner: true, isWritable: false }, { pubkey: rulePda(owner), isSigner: false, isWritable: true }],
    data: Buffer.from(REVOKE_DISC),
  }));
  tx.add(createRevokeInstruction(ata, owner));
  try {
    onStep("Approve in your wallet…");
    const signature = await wallet.sendTransaction(tx, connection);
    onStep("Confirming on devnet…");
    const latest = await connection.getLatestBlockhash("confirmed");
    const r = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
    if (r.value.err) return { ok: false, error: explainText(JSON.stringify(r.value.err)) };
    return { ok: true, signature };
  } catch (e) {
    return { ok: false, error: explainText((e as Error).message || "user rejected") };
  }
}
