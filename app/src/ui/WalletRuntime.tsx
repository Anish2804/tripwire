"use client";
// The wallet runtime: loaded on demand by ui/wallet.tsx (its own async chunk). Solflare + Phantom via the Solana
// wallet adapter. The wallet only SIGNS; the Tripwire server builds, simulates and submits transactions to devnet,
// so the connection below is used only by the adapter and by the browser-only Revoke (which must work even if the
// Tripwire server is down). Balance reads go through /api/funds (D107).
import { useEffect, useMemo } from "react";
import { ConnectionProvider, WalletProvider, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletModalProvider, useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import "@solana/wallet-adapter-react-ui/styles.css";
import type { RuntimeState } from "./wallet";

const DEVNET = "https://api.devnet.solana.com";
// Stable config: ConnectionProvider's default `{ commitment: "confirmed" }` is a new object on every render, which
// makes a new Connection each time (@solana/wallet-adapter-react 0.15.40 ConnectionProvider.js).
const CONFIG = { commitment: "confirmed" } as const;

function Reporter({ onState }: { onState: (s: RuntimeState) => void }) {
  const wallet = useWallet();
  const { connection } = useConnection();
  const { setVisible } = useWalletModal();
  useEffect(() => { onState({ wallet, connection, setModalVisible: setVisible }); }, [wallet, connection, setVisible, onState]);
  return null;
}

export default function WalletRuntime({ onState }: { onState: (s: RuntimeState) => void }) {
  // Solflare first: the picker keeps this order within "installed" and "not installed" (wallet-adapter-react-ui WalletModal).
  // An installed Phantom or Solflare registers itself as a Wallet Standard wallet, and the adapter then drops the
  // legacy adapter with a console warning ("…can be removed from your app"). Keep each legacy adapter only when that
  // wallet is not injected, so the picker can still list it as "not installed" with an install link. Detection is
  // the adapters' own (wallet-adapter-phantom / -solflare src/adapter.ts).
  const wallets = useMemo(() => {
    const w = window as Window & { phantom?: { solana?: { isPhantom?: boolean } }; solana?: { isPhantom?: boolean }; solflare?: { isSolflare?: boolean }; SolflareApp?: unknown };
    const phantomInjected = !!(w.phantom?.solana?.isPhantom || w.solana?.isPhantom);
    const solflareInjected = !!(w.solflare?.isSolflare || w.SolflareApp);
    return [...(solflareInjected ? [] : [new SolflareWalletAdapter()]), ...(phantomInjected ? [] : [new PhantomWalletAdapter()])];
  }, []);
  return (
    <ConnectionProvider endpoint={DEVNET} config={CONFIG}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <Reporter onState={onState} />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
