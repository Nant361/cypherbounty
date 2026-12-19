"use client";
import { useEffect, useRef, useState, useContext, useSyncExternalStore, createContext, type ReactNode } from "react";
import { useConnect, useConnectors, useDisconnect, useSwitchChain, type Connector } from "wagmi";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowUpRight, Wallet, type LucideIcon, ShieldCheck } from "lucide-react";
import type { Address, WalletClient } from "viem";
import { toast } from "sonner";
import { api, errorLabel, Notice } from "@/lib/api";
import { checkChallenge, progress, signInError, type SignInStep } from "@/lib/sign-in";
import { assertWallet, useWallet } from "@/lib/use-wallet";
import { short, type Project } from "@shared/program";
import { useProject } from "@/lib/use-program";
import { CopyAddress, Dialog, Empty } from "./common";
import { CopyPublic } from "./copy-public";

type Identity = ReturnType<typeof useWallet> & { connect: () => void; signedIn: boolean; signInStep?: SignInStep;
  signIn: () => void; sessionError?: string; checking: boolean };
const WalletContext = createContext<Identity | null>(null);
export function useIdentity() {
  return useContext(WalletContext)!;
}
export type Session = { wallet: WalletClient; account: Address; project: Project };

function ConnectorOption({ connector, select, pending }: {
  connector: Connector; select: () => void; pending: boolean;
}) {
  const [available, setAvailable] = useState<boolean>();
  useEffect(() => {
    void connector.getProvider().then(provider => setAvailable(Boolean(provider))).catch(() => setAvailable(false));
  }, [connector]);
  if (available === false) return <div className="notice">
    <p>No browser wallet detected. Already have a wallet? Paste this link into the browser inside your wallet app.</p>
    <CopyPublic page/>
    <p>Local drafts and report keys stay in this browser. The link only opens the page.</p>
    <a className="link" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
      Get MetaMask <ArrowUpRight size={16} /></a></div>;
  return <button className="btn secondary wide" disabled={!available || pending} onClick={select}>
    <Wallet size={17} />{connector.id === "injected" ? "Browser wallet" : connector.name}</button>;
}

export function WalletScope({ children }: { children: ReactNode }) {
  const identity = useWallet();
  const { account, wallet, wrongChain } = identity;
  const connectors = useConnectors();
  const options = connectors.length > 1 ? connectors.filter(c => c.id !== "injected") : connectors;
  const connect = useConnect(), disconnect = useDisconnect(), switcher = useSwitchChain();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [signInStep, setSignInStep] = useState<SignInStep>();
  const [error,setError] = useState<string>();
  const cache = useQueryClient();
  const sessionKey = ["session", account] as const;
  const session = useQuery({
    queryKey: sessionKey, enabled: !!wallet && !!account, refetchInterval: 60_000,
    queryFn: async () => (await api<{ wallet: Address | null }>("auth/session", account)).wallet === account,
  });
  useEffect(() => {
    const expire = (event: Event) => {
      if ((event as CustomEvent).detail === account) cache.setQueryData(["session", account], false);
    };
    window.addEventListener("cb-expired", expire);
    return () => window.removeEventListener("cb-expired", expire);
  }, [account, cache]);
  async function signIn() {
    if (!wallet || !account || signInStep) return;
    let step: SignInStep = "challenge";
    setSignInStep(step);
    setError(undefined);
    try {
      const { message } = await api<{ message: string }>("auth/nonce", account, { address: account });
      checkChallenge(message, account, window.location);
      step = "signature";
      setSignInStep(step);
      const signer = await assertWallet(wallet);
      const signature = await wallet.signMessage({ message, account: signer });
      await assertWallet(wallet);
      step = "verification";
      setSignInStep(step);
      const verified = await api<{ wallet: Address }>("auth/verify", account, { signature });
      if (verified.wallet !== account) throw new Notice("The signed account changed. Reconnect your wallet and try again.");
      // Confirm the HttpOnly cookie survived the wallet round trip before opening private views.
      step = "session";
      setSignInStep(step);
      const current = await session.refetch();
      if (current.isError) throw current.error;
      if (!current.data) throw new Notice("The session was not saved. Allow cookies for this site, then sign in again.");
      setOpen(false);
    } catch (err) { setError(signInError(err, step)); }
    finally { setSignInStep(undefined); }
  }
  async function leave() {
    try { await api("auth/logout", account, {}); }
    catch { toast.warning("Server sign-out failed. The session expires within one hour."); }
    cache.clear();
    disconnect.mutate();
    setOpen(false);
  }
  function showWallet() {
    opener.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setError(undefined);
    setOpen(true);
  }
  function dismissWallet() {
    setOpen(false);
    requestAnimationFrame(() => {
      // The mobile menu unmounts its wallet button when the wallet dialog opens.
      const trigger = opener.current?.isConnected ? opener.current : document.querySelector<HTMLButtonElement>(".wallet-btn");
      trigger?.focus({ preventScroll: true });
    });
  }
  const signedIn = session.data === true && !session.isError;
  const sessionError = error || (!signInStep && session.isError ? signInError(session.error, "session") : undefined);
  return <WalletContext.Provider value={{...identity, connect: showWallet,
    signedIn, signIn, signInStep, checking: !!wallet && session.isPending,
    sessionError: open ? undefined : sessionError}}>
    {children}
    {open && <Dialog title={wrongChain ? "Switch network" : account ? "Your wallet" : "Connect wallet"}
      close={dismissWallet}>
      {!account ? <>
        <p>Choose a wallet for BSC Testnet. Connecting lets the app see your public address.</p>
        {options.map(c => <ConnectorOption key={c.uid} connector={c} pending={connect.isPending}
          select={() => connect.mutate({ connector: c }, {
            onSuccess: () => setOpen(false), onError: err => setError(errorLabel(err)),
          })} />)}
      </> : <>
        <CopyAddress value={account} full />
        {wrongChain ? <>
          <p>Transactions and private reports require BSC Testnet (chain 97).</p>
          <button className="btn" disabled={switcher.isPending} onClick={() => switcher.mutate({ chainId: 97 }, {
            onError: err => setError(errorLabel(err)), onSuccess: () => setOpen(false),
          })}>Switch to BSC Testnet</button>
        </> : signedIn ? <p>Signed in on BSC Testnet.</p> :
          <button className="btn" onClick={signIn} disabled={!!signInStep || !wallet}>{signInStep ? progress[signInStep] : "Sign in"}</button>}
        <button className="btn secondary" onClick={leave}>Disconnect</button>
      </>}
      {sessionError && <p role="alert">{sessionError}</p>}
    </Dialog>}
  </WalletContext.Provider>;
}

const subscribeHydration = () => () => {};
export function WalletButton({ onOpen }: { onOpen?: () => void }) {
  const { account, wrongChain, connect } = useIdentity();
  const ready = useSyncExternalStore(subscribeHydration, () => true, () => false);
  const label = wrongChain ? "Switch network" : account ? short(account) : "Connect wallet";
  const Icon: LucideIcon = wrongChain ? AlertCircle : Wallet;
  return <button className="btn wallet-btn" aria-label={label} disabled={!ready} onClick={() => { onOpen?.(); connect(); }}>
    <Icon size={18} /><span>{label}</span></button>;
}

export function AuthGate({ children, creating = false }: { children: (session: Session) => ReactNode; creating?: boolean }) {
  const project = useProject();
  const { account, wallet, wrongChain, checking, connect, signedIn, signIn, sessionError, signInStep, isReconnecting } = useIdentity();
  if (isReconnecting || checking) return <p role="status">Checking your wallet…</p>;
  if (!account || wrongChain) return <Empty title={wrongChain ? "Switch to BSC Testnet" : "Connect your wallet"}
    action={<button className="btn" onClick={connect}><Wallet size={17}/>{wrongChain ? "Switch network" : "Connect wallet"}</button>}>
    {wrongChain ? "This program runs on chain 97. Switch networks before continuing." : creating ?
      "Use the wallet that will own the escrow and approve rewards. Deployment costs testnet gas." :
      "Use the wallet linked to your reports and rewards. You’ll sign a message to access private data."}
  </Empty>;
  if (!signedIn || !wallet) return <Empty title="Sign in with your wallet"
    action={<><button className="btn" onClick={signIn} disabled={!wallet || !!signInStep}><ShieldCheck size={17}/>
      {signInStep ? progress[signInStep] : "Sign in"}</button>
      {sessionError && <p role="alert">{sessionError}</p>}</>}>
    Confirm ownership of {short(account)}. This signature costs no gas.
  </Empty>;
  return children({ wallet, account, project });
}
