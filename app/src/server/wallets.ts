// Labels for the project's own wallets, from the committed deployment record (public keys only). Every wallet listed
// here is excluded from the "outside wallets" count (server/activity.ts).
// The farm wallet is always "keeper test wallet" and never presented as a user (SPEC OFF-CHAIN).
import dep from "../../../deployments/devnet.json";

const LABELS: Record<string, string> = {
  [dep.admin]: "admin",
  [dep.keeper]: "keeper wallet",
  [dep.farm_keeper_test_wallet]: "keeper test wallet",
  [dep.faucet]: "faucet",
  [dep.ui_test_wallet]: "UI test wallet (project)",
  [dep.author_wallet]: "author's wallet (project)",
  ...Object.fromEntries(dep.e2e_test_wallets.map((w) => [w, "E2E test wallet (project)"])),
};

export const knownWallets = () => LABELS;
export const deployment = dep;
