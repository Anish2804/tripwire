// D118: move the program's upgrade authority from the single admin key to a 2-of-2 Squads v4 multisig on devnet.
// Squads v4 program SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf (docs.squads.so, same id on mainnet and devnet;
// checked executable on devnet 2026-12-06). SDK @sqds/multisig 2.1.4: signatures read from the installed .d.ts.
//
// Two steps, run separately:
//   npx tsx scripts/squads_upgrade_authority.ts create <member2 pubkey>
//       creates the multisig (members: admin key + member2, threshold 2, no config authority, no time lock) and
//       records it in deployments/devnet.json. Harmless: the program is not touched.
//   npx tsx scripts/squads_upgrade_authority.ts transfer --yes
//       re-reads the multisig ON CHAIN, checks members and threshold, then runs
//       `solana program set-upgrade-authority <program> --new-upgrade-authority <vault>
//        --skip-new-upgrade-authority-signer-check` signed by the admin key (the vault is a PDA and cannot sign).
//       IRREVERSIBLE for the single key: afterwards every upgrade needs both members' approval.
// The admin key keeps its in-program admin role (fund, sigma, pause, keeper); only upgrades move to the multisig.
import { readFileSync, writeFileSync } from "fs";
import { execFileSync } from "child_process";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import * as multisig from "@sqds/multisig";
import * as c from "./lib/client";

const DEP = "deployments/devnet.json";
type Squads = { program: string; multisig: string; vault: string; create_key: string; members: string[]; threshold: number; create_tx: string; created_at: string; transfer_tx?: string; transferred_at?: string };

(async () => {
  c.loadEnv();
  const [cmd, arg] = process.argv.slice(2);
  const conn = new Connection(c.requireEnv("RPC_URL"), "confirmed");
  const admin = c.loadKeypair(c.requireEnv("ADMIN_KEYPAIR_PATH"));
  const dep = JSON.parse(readFileSync(DEP, "utf8"));
  const programId = new PublicKey(dep.program_id);
  if (admin.publicKey.toBase58() !== dep.admin) throw new Error(`ADMIN_KEYPAIR_PATH is ${admin.publicKey.toBase58()}, deployments says admin ${dep.admin}`);

  if (cmd === "create") {
    if (dep.squads) throw new Error(`a multisig is already recorded: ${dep.squads.multisig}`);
    const member2 = new PublicKey(arg ?? "");
    if (!PublicKey.isOnCurve(member2.toBytes())) throw new Error("member 2 must be a wallet (on-curve) address, not a PDA");
    if (member2.equals(admin.publicKey)) throw new Error("member 2 must differ from the admin key");
    const createKey = Keypair.generate(); // one-time seed for the multisig address; not needed after creation
    const [multisigPda] = multisig.getMultisigPda({ createKey: createKey.publicKey });
    const [vault] = multisig.getVaultPda({ multisigPda, index: 0 });
    const [cfgPda] = multisig.getProgramConfigPda({});
    const cfg = await multisig.accounts.ProgramConfig.fromAccountAddress(conn, cfgPda);
    console.log(`Squads creation fee on this cluster: ${cfg.multisigCreationFee.toString()} lamports`);
    const all = multisig.types.Permissions.all();
    const sig = await multisig.rpc.multisigCreateV2({
      connection: conn, treasury: cfg.treasury, createKey, creator: admin, multisigPda, configAuthority: null,
      threshold: 2, members: [{ key: admin.publicKey, permissions: all }, { key: member2, permissions: all }],
      timeLock: 0, rentCollector: null, memo: "Tripwire upgrade authority (2-of-2)", sendOptions: { skipPreflight: false },
    });
    await conn.confirmTransaction(sig, "confirmed");
    const rec: Squads = { program: multisig.PROGRAM_ADDRESS, multisig: multisigPda.toBase58(), vault: vault.toBase58(), create_key: createKey.publicKey.toBase58(),
      members: [admin.publicKey.toBase58(), member2.toBase58()], threshold: 2, create_tx: sig, created_at: new Date().toISOString() };
    dep.squads = rec; writeFileSync(DEP, JSON.stringify(dep, null, 2) + "\n");
    console.log(JSON.stringify(rec, null, 2));
    return;
  }

  if (cmd === "transfer") {
    const rec = dep.squads as Squads | undefined;
    if (!rec) throw new Error("run `create` first");
    if (rec.transfer_tx) throw new Error(`already transferred: ${rec.transfer_tx}`);
    const ms = await multisig.accounts.Multisig.fromAccountAddress(conn, new PublicKey(rec.multisig));
    const members = ms.members.map((m) => m.key.toBase58()).sort();
    const [vault] = multisig.getVaultPda({ multisigPda: new PublicKey(rec.multisig), index: 0 });
    console.log(`on chain: threshold ${ms.threshold}, members ${members.join(", ")}, config authority ${ms.configAuthority.toBase58()}, time lock ${ms.timeLock}`);
    if (ms.threshold !== 2 || members.length !== 2 || members.join() !== [...rec.members].sort().join()) throw new Error("multisig on chain does not match the record");
    if (!ms.configAuthority.equals(PublicKey.default)) throw new Error("multisig has a config authority; expected none (autonomous)");
    if (vault.toBase58() !== rec.vault) throw new Error("vault PDA mismatch");
    if (arg !== "--yes") { console.log(`DRY RUN. Would set the upgrade authority of ${programId.toBase58()} to vault ${vault.toBase58()}. Re-run with --yes.`); return; }
    const out = execFileSync("solana", ["program", "set-upgrade-authority", programId.toBase58(), "--new-upgrade-authority", vault.toBase58(),
      "--skip-new-upgrade-authority-signer-check", "--keypair", c.requireEnv("ADMIN_KEYPAIR_PATH"), "--url", c.requireEnv("RPC_URL"), "--output", "json"], { encoding: "utf8" });
    console.log(out.trim());
    const shown = execFileSync("solana", ["program", "show", programId.toBase58(), "--url", c.requireEnv("RPC_URL"), "--output", "json"], { encoding: "utf8" });
    const authority = JSON.parse(shown).authority as string;
    console.log(`program authority now: ${authority}`);
    if (authority !== vault.toBase58()) throw new Error("authority did not change to the vault");
    const sigs = await conn.getSignaturesForAddress(new PublicKey(JSON.parse(shown).programdataAddress), { limit: 1 });
    rec.transfer_tx = sigs[0]?.signature; rec.transferred_at = new Date().toISOString();
    dep.squads = rec; writeFileSync(DEP, JSON.stringify(dep, null, 2) + "\n");
    console.log(`recorded transfer tx ${rec.transfer_tx}`);
    return;
  }
  console.log("usage: create <member2 pubkey> | transfer [--yes]");
})().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
