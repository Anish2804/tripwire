// Labels for the project's own wallets, from the committed deployment record (public keys only).
// The farm wallet is always "keeper test wallet" and never presented as a user (SPEC OFF-CHAIN).
import dep from "../../../deployments/devnet.json";

const LABELS: Record<string, string> = {
  [dep.admin]: "admin",
  [dep.keeper]: "keeper wallet (relayer)",
  [dep.farm_keeper_test_wallet]: "keeper test wallet",
  [dep.faucet]: "faucet",
};

export const knownWallets = () => LABELS;
export const deployment = dep;
