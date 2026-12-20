"use client";
import { useEffect, useRef, useState, useContext, useSyncExternalStore, createContext, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useConnect, useConnectors, useDisconnect, useSwitchChain, type Connector } from "wagmi";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowUpRight, LogIn, Wallet, type LucideIcon, ShieldCheck } from "lucide-react";
import type { Address, WalletClient } from "viem";
import { toast } from "sonner";
import { api, errorLabel, Notice } from "@/lib/api";
import { checkChallenge, progress, signInError, type SignInStep } from "@/lib/sign-in";
import { assertWallet, useWallet } from "@/lib/use-wallet";
import { short, type Project } from "@shared/program";
import { useProject } from "@/lib/use-program";
import { loginForPath, logins, rememberLogin, routeSection, type Login, type LoginChoice } from "@/lib/roles";
import { CopyAddress, Dialog, Empty } from "./common";
import { CopyPublic } from "./copy-public";
import { LoginChoices } from "./login-choices";

// A path can require a role, but following a link must never select that role.
const LoginContext = createContext<{ chosen?: Login; choose: (choice?: LoginChoice) => void } | null>(null);
export function LoginScope({ initial, children }: { initial?: LoginChoice; children: ReactNode }) {
  const [choice,choose] = useState(initial);
  return <LoginContext.Provider value={{chosen:choice?.role,choose}}>{children}</LoginContext.Provider>;
}

type Identity = ReturnType<typeof useWallet> & { connect: () => void; login?: Login; signedIn: boolean; signInStep?: SignInStep;
  changeRole: (next: Login) => Promise<boolean>; switching: boolean; roleError?: string; sessionRole?: Login;
  signIn: () => void; sessionError?: string; checking: boolean };
const WalletContext = createContext<Identity | null>(null);
export function useIdentity() {
  return useContext(WalletContext)!;
}
export type Session = { wallet: WalletClient; account: Address; project: Project; login: Login };
type Authenticated = { wallet: Address; role: Login };

async function readSession(account: Address, signal?: AbortSignal) {
  const current = await api<Authenticated | { wallet: null }>("auth/session",account,undefined,signal);
  return current.wallet === account && Object.hasOwn(logins,current.role) ? current.role : null;
}

export async function requireSessionRole(account: Address, login: Login) {
  if (await readSession(account) !== login) {
    throw new Notice("Your session changed. Reload and confirm your role before signing.");
  }
}

function ConnectorOption({ connector, select, pending, primary }: {
  connector: Connector; select: () => void; pending: boolean; primary: boolean;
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
  return <button className={primary ? "btn wide" : "btn secondary wide"} disabled={!available || pending} onClick={select}>
    <Wallet size={17} />{connector.id === "injected" ? "Browser wallet" : connector.name}</button>;
}

export function WalletOptions({ role, back }: { role: Login; back?: () => void }) {
  const { choose } = useContext(LoginContext)!;
  const connectors = useConnectors();
  const options = connectors.length > 1 ? connectors.filter(c => c.id !== "injected") : connectors;
  const connect = useConnect();
  async function chooseConnector(connector: Connector) {
    const choice = {role};
    choose(choice);
    try {
      await connect.mutateAsync({ connector });
      rememberLogin(choice);
    } catch { choose(); }
  }
  return <>
    <p>Connect your wallet on BSC Testnet. Signing in costs no gas.</p>
    {options.map(c => <ConnectorOption key={c.uid} connector={c} pending={connect.isPending} primary={options.length === 1}
      select={() => chooseConnector(c)}/>)}
    {connect.error && <p role="alert">{errorLabel(connect.error)}</p>}
    {back && <button type="button" className="link" disabled={connect.isPending} onClick={back}>Choose another role</button>}
  </>;
}

export function WalletScope({ children }: { children: ReactNode }) {
  const identity = useWallet();
  const {chosen, choose} = useContext(LoginContext)!;
  const pathname = usePathname();
  const { account, wallet, wrongChain } = identity;
  const disconnect = useDisconnect(), switcher = useSwitchChain();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Login>();
  const opener = useRef<HTMLButtonElement | null>(null);
  const [signInStep, setSignInStep] = useState<SignInStep>();
  const [error,setError] = useState<string>();
  const [roleError,setRoleError] = useState<string>();
  const [switching,setSwitching] = useState(false);
  const cache = useQueryClient();
  const sessionKey = ["session", account] as const;
  const session = useQuery({
    queryKey: sessionKey, enabled: !!account && !wrongChain, refetchInterval: 60_000, refetchOnWindowFocus:"always",
    queryFn: ({signal}) => account ? readSession(account, signal) : null,
  });
  useEffect(() => {
    const expire = (event: Event) => {
      if ((event as CustomEvent).detail === account) cache.setQueryData(["session", account], null);
    };
    window.addEventListener("cb-expired", expire);
    return () => window.removeEventListener("cb-expired", expire);
  }, [account, cache]);
  async function changeRole(next: Login) {
    if (!account || signInStep || switching || session.isLoading) return false;
    setSwitching(true);
    setRoleError(undefined);
    setError(undefined);
    try {
      if (session.data && session.data !== next) {
        const updated = await api<Authenticated>("auth/role", account, {role:next});
        if (updated.wallet !== account || updated.role !== next) throw new Notice("Could not confirm the new role. Try again.");
        await cache.cancelQueries({queryKey:sessionKey});
        cache.setQueryData(sessionKey,next);
      }
      choose({role:next});
      rememberLogin({role:next});
      return true;
    } catch (err) {
      setRoleError(errorLabel(err));
      return false;
    } finally { setSwitching(false); }
  }
  async function signIn() {
    if (!wallet || !account || !chosen || signInStep || switching || session.isPending ||
        (session.data && session.data !== chosen)) return;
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
      const verified = await api<Authenticated>("auth/verify", account, { signature, role:chosen });
      if (verified.wallet !== account) throw new Notice("The signed account changed. Reconnect your wallet and try again.");
      if (verified.role !== chosen) throw new Notice("Could not confirm your role. Choose your role again.");
      // Confirm the HttpOnly cookie survived the wallet round trip before opening private views.
      step = "session";
      setSignInStep(step);
      const current = await session.refetch();
      if (current.isError) throw current.error;
      if (!current.data) throw new Notice("The session was not saved. Allow cookies for this site, then sign in again.");
      if (current.data !== chosen) throw new Notice("Your role changed. Confirm your role to continue.");
      setOpen(false);
    } catch (err) { setError(signInError(err, step)); }
    finally { setSignInStep(undefined); }
  }
  async function leave() {
    try { await api("auth/logout", account, {}); }
    catch { toast.warning("Server sign-out failed. The session expires within one hour."); }
    cache.clear();
    rememberLogin();
    choose();
    disconnect.mutate();
    setOpen(false);
  }
  function showWallet() {
    opener.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setError(undefined);
    setRole(undefined);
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
  const signedIn = !!wallet && !!chosen && session.data === chosen && !session.isError;
  const sessionError = error || (!signInStep && session.isError ? signInError(session.error, "session") : undefined);
  return <WalletContext.Provider value={{...identity, connect: showWallet, login: account ? chosen : undefined,
    changeRole, switching, roleError, sessionRole: session.data ?? undefined,
    signedIn, signIn, signInStep, checking: !!account && !wrongChain && session.isPending,
    sessionError: open ? undefined : sessionError}}>
    {children}
    {open && !account && <Dialog key={role ?? "roles"} title={role ? "Log in as " + logins[role].title : "Log in as"}
      close={dismissWallet}>
      {role ? <WalletOptions role={role} back={() => setRole(undefined)}/> :
        <LoginChoices close={() => setOpen(false)} local={{ pathname, choose:setRole }}/>}
    </Dialog>}
    {open && account && <Dialog title={wrongChain ? "Switch network" : "Your wallet"} close={dismissWallet}>
      <CopyAddress value={account} full />
      {wrongChain ? <>
        <p>Transactions and private reports require BSC Testnet (chain 97).</p>
        <button className="btn" disabled={switcher.isPending} onClick={() => switcher.mutate({ chainId: 97 }, {
          onError: err => setError(errorLabel(err)), onSuccess: () => setOpen(false),
        })}>Switch to BSC Testnet</button>
      </> : session.isPending ? <p role="status">Checking your wallet…</p> :
        !chosen || (session.data && session.data !== chosen) ? <>
          {session.data && <p>Your active role is {logins[session.data].title}.</p>}
          <Link className="btn" href="/login" onClick={() => setOpen(false)}>Choose another role</Link>
        </> : signedIn ? <p>Signed in as {logins[chosen].title} on BSC Testnet.</p> :
        <button className="btn" onClick={signIn} disabled={!!signInStep || !wallet}>{signInStep ? progress[signInStep] : "Sign in"}</button>}
      <button className="btn secondary" onClick={leave}>Disconnect</button>
      {sessionError && <p role="alert">{sessionError}</p>}
    </Dialog>}
  </WalletContext.Provider>;
}

const subscribeHydration = () => () => {};
export function SwitchRole({ role, href }: { role: Login; href?: string }) {
  const { changeRole, switching, signInStep, roleError } = useIdentity();
  const router = useRouter();
  return <>
    <button type="button" className="btn" disabled={switching || !!signInStep} onClick={async () => {
      if (await changeRole(role) && href) router.push(href);
    }}>Switch to {logins[role].title}</button>
    {roleError && <p role="alert">{roleError}</p>}
  </>;
}

// Guard the entire page, including drafts, pending deployments and private queries
// that otherwise mount before an action's wallet prompt.
export function RoleBoundary({ children }: { children: ReactNode }) {
  const path = usePathname();
  const required = loginForPath(path);
  const workspace = routeSection(path) === "workspace";
  const { account, login, checking, isReconnecting, sessionRole } = useIdentity();
  const ready = useSyncExternalStore(subscribeHydration, () => true, () => false);
  if (!required && !workspace && path !== "/work") return children;
  if (!ready || isReconnecting || checking) return <p role="status" className="page narrow">Checking your wallet…</p>;
  if (!account) return children;
  if (!login || (workspace && login === "researcher")) return <div className="page narrow stack">
    <h1>Choose a role</h1>
    <p>{workspace ? "Open your customer or triager workspace with the wallet assigned to this program." :
      "Choose the role you want to use with this wallet."}</p>
    <Link className="btn" href="/login">Choose another role</Link>
  </div>;
  const target = required ?? login;
  const stale = sessionRole && sessionRole !== login;
  if (login !== target || stale) return <div className="page narrow stack">
    <h1>{logins[target].title} access required</h1>
    <p>{stale ? "Your session changed in another tab." :
      "You’re using CipherBounty as " + logins[login].title + "."} Switch roles to continue with this wallet.</p>
    <div className="row">
      <SwitchRole role={target}/>
      {stale ? <Link className="link" href="/login">Choose another role</Link> :
        <Link className="link" href="/work">My work</Link>}
    </div>
  </div>;
  return children;
}

export function WalletButton({ onOpen }: { onOpen?: () => void }) {
  const pathname = usePathname();
  const { account, wrongChain, connect } = useIdentity();
  const ready = useSyncExternalStore(subscribeHydration, () => true, () => false);
  if (!account && (pathname === "/login" || pathname.startsWith("/login/"))) return null;
  const label = wrongChain ? "Switch network" : account ? short(account) : "Log in";
  const Icon: LucideIcon = wrongChain ? AlertCircle : account ? Wallet : LogIn;
  return <button className="btn wallet-btn" aria-label={label} disabled={!ready} onClick={() => { onOpen?.(); connect(); }}>
    <Icon size={18} /><span>{label}</span></button>;
}

export function AuthGate({ children, creating = false }: { children: (session: Session) => ReactNode; creating?: boolean }) {
  const project = useProject();
  const pathname = usePathname();
  const { account, wallet, login, wrongChain, checking, connect, signedIn, signIn, sessionError, signInStep, isReconnecting } = useIdentity();
  const role = loginForPath(pathname) ?? login;
  if (isReconnecting || checking) return <p role="status">Checking your wallet…</p>;
  if (wrongChain) return <Empty title="Switch to BSC Testnet"
    action={<button className="btn" onClick={connect}>Switch network</button>}>
    This program runs on chain 97. Switch networks before continuing.
  </Empty>;
  if (!account) return <Empty title="Log in to continue"
    action={<button className="btn" onClick={connect}>Choose role</button>}>
    {creating ? "Choose Customer to create this program. Deployment costs testnet gas." :
      role === "customer" ? "Choose Customer to manage funding and rewards for this program." :
      role === "triager" ? "Choose Triager to review reports assigned to you." :
      role === "researcher" ? "Choose Researcher to submit reports and manage your rewards." :
      "Choose your role, then connect the wallet you use for this program."}
  </Empty>;
  if (!signedIn || !wallet || !login) return <Empty title={pathname.startsWith("/login/") ? "Confirm your wallet" :
    role ? "Sign in as " + logins[role].title : "Sign in with your wallet"}
    action={<><button className="btn" onClick={signIn} disabled={!wallet || !!signInStep}><ShieldCheck size={17}/>
      {signInStep ? progress[signInStep] : "Sign in"}</button>
      {sessionError && <p role="alert">{sessionError}</p>}</>}>
    Confirm ownership of {short(account)}. This signature costs no gas.
  </Empty>;
  return children({ wallet, account, project, login });
}
