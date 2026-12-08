"use client";
// Wallet bridge. The Solana wallet adapter, its modal, web3.js and their crypto dependencies (~120 KB gzip) live in
// one async chunk (WalletRuntime) that loads only on intent: a Connect click, prepare() (e.g. picking a strike on
// /trade), or a returning user whose last wallet the adapter remembered in localStorage ("walletName", the adapter's
// default key; checked in @solana/wallet-adapter-react WalletProvider.js). Pages read wallet state through
// useWallet()/useConnection() from here, so a visit that never touches a wallet never downloads that code.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { WalletContextState } from "@solana/wallet-adapter-react";
import type { Connection } from "@solana/web3.js";

export type RuntimeState = { wallet: WalletContextState; connection: Connection; setModalVisible: (open: boolean) => void };
type Status = "idle" | "loading" | "ready" | "error";

/** The subset of the adapter's state the pages use; all empty until the runtime is loaded and a wallet connects. */
export type WalletLike = Pick<WalletContextState, "publicKey" | "connected" | "connecting" | "signTransaction" | "sendTransaction" | "disconnect" | "wallet">;

interface Bridge {
  status: Status;
  rt: RuntimeState | null;
  prepare: () => void;
  connect: () => void;
}

const Ctx = createContext<Bridge | null>(null);
const STORAGE_KEY = "walletName";

export function WalletBridge({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>("idle");
  const [Runtime, setRuntime] = useState<ComponentType<{ onState: (s: RuntimeState) => void }> | null>(null);
  const [rt, setRt] = useState<RuntimeState | null>(null);
  const openWhenReady = useRef(false);

  const prepare = useCallback(() => {
    if (status !== "idle") return;
    setStatus("loading");
    import("./WalletRuntime")
      .then((m) => { setRuntime(() => m.default); })
      .catch(() => setStatus("error"));
  }, [status]);

  const connect = useCallback(() => {
    if (rt) { rt.setModalVisible(true); return; }
    openWhenReady.current = true;
    prepare();
  }, [rt, prepare]);

  const onState = useCallback((s: RuntimeState) => {
    setRt(s);
    setStatus("ready");
    if (openWhenReady.current) { openWhenReady.current = false; s.setModalVisible(true); }
  }, []);

  // Returning user: restore the remembered wallet once the page is idle (after load, so it never competes with it).
  useEffect(() => {
    let remembered = false;
    try { remembered = !!window.localStorage.getItem(STORAGE_KEY); } catch { /* storage blocked */ }
    if (!remembered) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(prepare); else setTimeout(prepare, 1500);
  }, [prepare]);

  const value = useMemo(() => ({ status, rt, prepare, connect }), [status, rt, prepare, connect]);
  // The runtime element must keep its identity across this bridge's own re-renders. Re-rendering it gives the
  // adapter a new Connection (ConnectionProvider's default config object is new on every render) and a new wallet
  // context object; Reporter then calls onState -> setRt -> re-render: an endless loop that pinned the CPU, blocked
  // navigation and re-ran /proof's balance read until the devnet RPC returned 429 (found 2026-12-06).
  const runtime = useMemo(() => (Runtime ? <Runtime onState={onState} /> : null), [Runtime, onState]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {runtime}
    </Ctx.Provider>
  );
}

function useBridge(): Bridge {
  const b = useContext(Ctx);
  if (!b) throw new Error("WalletBridge missing");
  return b;
}

const EMPTY: WalletLike = { publicKey: null, connected: false, connecting: false, wallet: null,
  signTransaction: undefined, sendTransaction: async () => { throw new Error("WalletNotConnected"); }, disconnect: async () => {} };

/** Wallet state for pages (same field names as the adapter's useWallet). */
export function useWallet(): WalletLike {
  const { rt } = useBridge();
  return rt?.wallet ?? EMPTY;
}

/** The adapter's devnet connection, or null until the wallet runtime is loaded. */
export function useConnection(): { connection: Connection | null } {
  const { rt } = useBridge();
  return { connection: rt?.connection ?? null };
}

/** Load the wallet code early without opening anything (call on clear intent, e.g. a strike is picked). */
export function usePrepareWallet() { return useBridge().prepare; }

/** Open the wallet picker (loading the wallet code first if needed): lets a page's main button connect. */
export function useConnectWallet() { return useBridge().connect; }

/** Header button: Connect → loads the runtime and opens the wallet picker; connected → address menu. */
export function WalletButton() {
  const { status, rt, connect } = useBridge();
  const w = rt?.wallet;
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const base = "btn-primary px-2.5 sm:min-w-[9.5rem] sm:px-3"; // the sm minimum keeps the swap to an address from shifting the bar; phones get no minimum so the bar fits 320 px
  if (!w?.connected || !w.publicKey) {
    const busy = status === "loading" || w?.connecting;
    return (
      <button className={base} onClick={connect} disabled={!!busy} aria-busy={!!busy}>
        {busy ? "Connecting…" : status === "error" ? "Retry wallet" : <>Connect<span className="hidden sm:inline">&nbsp;wallet</span></>}
      </button>
    );
  }
  const addr = w.publicKey.toBase58();
  return (
    <div className="relative">
      <button className={base} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        <span className="font-mono">{addr.slice(0, 4)}…{addr.slice(-4)}</span>
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-44 rounded-md border border-line bg-paper py-1 text-sm shadow-sm">
          <button role="menuitem" className="block w-full px-3 py-2 text-left hover:bg-wash"
            onClick={() => { navigator.clipboard?.writeText(addr).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>
            {copied ? "Copied" : "Copy address"}
          </button>
          <button role="menuitem" className="block w-full px-3 py-2 text-left hover:bg-wash" onClick={() => { setOpen(false); rt!.setModalVisible(true); }}>Change wallet</button>
          <button role="menuitem" className="block w-full px-3 py-2 text-left hover:bg-wash" onClick={() => { setOpen(false); void w.disconnect(); }}>Disconnect</button>
        </div>
      ) : null}
    </div>
  );
}
