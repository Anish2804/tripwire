"use client";
// Wallet signs the server-built transaction; the server submits it. Errors come back in plain English.
import type { VersionedTransaction } from "@solana/web3.js";
import type { WalletLike } from "./wallet";
import type { Built, Sent } from "@shared/types";
import { explainText, PLAIN_OTHER } from "@shared/errors";
import { api } from "./bits";

const b64ToBytes = (b: string) => Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
const bytesToB64 = (u: Uint8Array) => { let s = ""; u.forEach((x) => { s += String.fromCharCode(x); }); return btoa(s); };

export type Outcome = { ok: true; sent: Sent; built: Built } | { ok: false; error: { error: string; message: string } };

export async function buildSignSend(wallet: WalletLike, buildUrl: string, body: Record<string, unknown>, onStep: (s: string) => void): Promise<Outcome> {
  if (!wallet.publicKey) return { ok: false, error: { error: "WalletNotConnected", message: PLAIN_OTHER.WalletNotConnected } };
  if (!wallet.signTransaction) return { ok: false, error: { error: "WalletCannotSign", message: PLAIN_OTHER.WalletCannotSign } };
  onStep("Checking the transaction on devnet…");
  const b = await api<Built>(buildUrl, { method: "POST", body: JSON.stringify({ ...body, wallet: wallet.publicKey.toBase58() }) });
  if (!b.ok) return b;
  onStep("Approve in your wallet…");
  let signed: VersionedTransaction;
  try {
    // web3.js is loaded here, on a real signing step, not with the page (it is already loaded with the wallet).
    const { VersionedTransaction: VT } = await import("@solana/web3.js");
    signed = await wallet.signTransaction(VT.deserialize(b64ToBytes(b.data.tx_base64)));
  } catch (e) {
    return { ok: false, error: explainText((e as Error).message || "user rejected") };
  }
  onStep("Sending to devnet…");
  const s = await api<Sent>("/api/tx/send", { method: "POST", body: JSON.stringify({ tx_base64: bytesToB64(signed.serialize()), last_valid_block_height: b.data.last_valid_block_height }) });
  if (!s.ok) return s;
  return { ok: true, sent: s.data, built: b.data };
}
