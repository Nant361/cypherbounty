"use client";
import { createContext, useContext, useState, useRef, useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Eye, EyeOff, LockKeyhole, ExternalLink } from "lucide-react";
import { isAddressEqual, parseEventLogs, zeroHash, type Address, type Hex } from "viem";
import { chain } from "@shared/network";
import { underlying } from "@/lib/wrapping";
import { display, escrowAt, explorer, programApi, short, statuses, token, tokenAbi, type Award, type Program } from "@shared/program";
import { api, errorLabel, Notice } from "@/lib/api";
import { revealError } from "@/lib/reveal-error";
import timings from "@chain/relay-timings.json";
import { send, waitForReceipt, withZama, settlement, type Call } from "@/lib/transactions";
import { useProgram, useProject } from "@/lib/use-program";
import { useReports } from "@/lib/use-reports";
import type { Session } from "./wallet";
import { Retry } from "./common";

type WalletAction = {
  session: Session; program: Program; busy: boolean;
  run: (name: string, prepare: () => Promise<Call>, action?: bigint | "revoke") => Promise<boolean>;
};
const Actions = createContext<WalletAction | null>(null);
export const useActions = () => useContext(Actions)!;

type Pending = NonNullable<Program["pending"]>;

function OperationTime({ session, pending }: { session: Session; pending: Pending }) {
  const key = "cb-observed:" + session.project.address + ":" + session.account;
  const [start] = useState(() => {
    const now = Date.now();
    try {
      const [id, raw] = (sessionStorage.getItem(key) ?? "").split(":");
      if (id === pending.id && /^\d{13}$/.test(raw) && Number(raw) <= now) return Number(raw);
    } catch { /* Elapsed time is optional. */ }
    return now;
  });
  const [elapsed, setElapsed] = useState(() => Math.floor((Date.now() - start) / 1000));
  useEffect(() => {
    try { sessionStorage.setItem(key, pending.id + ":" + start); } catch {}
    const timer = window.setInterval(() => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [key, pending.id, start]);
  const reference = pending.operation === "Reservation" ? timings.reserveSeconds :
    pending.operation === "Claim" ? timings.claimSeconds : null;
  return <p className="subtle">
    Tracked for <code>{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</code> in this tab.
    {reference && <> One Relay V2 {pending.operation.toLowerCase()} took {reference}s between transactions. Timing varies.</>}
  </p>;
}

function PendingOperation({ pending, waiting }: { pending: Pending; waiting: boolean }) {
  const { session, run, busy } = useActions();
  const claim = pending.operation === "Claim";
  const rewards = useReports(session, "rewards", claim);
  const mine = claim ? rewards.data?.some(report => report.awardId === pending.award)
    : session.account === session.project.owner;
  const id = BigInt(pending.id);
  // Prepare only the public outcome. Private balances and signing stay behind explicit wallet actions.
  const proof = useQuery({
    queryKey: ["finalize", session.project.address, session.account, pending.id, pending.operation, pending.award],
    queryFn: () => withZama(session, sdk => sdk.prepareFinalization(id)),
    enabled: !busy, retry: false, gcTime: 0, staleTime: Infinity,
    refetchInterval: query => query.state.data ? false : 15_000,
  });
  const ready = proof.data && !proof.error ? proof.data : undefined;
  const unavailable = !busy && !proof.isFetching && !ready;
  return <section id="pending-operation" tabIndex={-1} className="panel pending between">
    <div className="grow">
      <h2>{pending.operation} pending</h2>
      <p>Operation #{pending.id}{pending.award !== zeroHash && <> · Reward <code>{short(pending.award)}</code></>}</p>
      <p role="status">{waiting ? "Check the existing receipt before continuing." :
        busy ? "Waiting for the current wallet action." :
        ready ? "Zama proof ready." :
        unavailable ? "Proof unavailable. We’ll check again in 15 seconds while this tab is active." :
        "Checking the public result with Zama…"}</p>
      <OperationTime session={session} pending={pending}/>
      <p>{claim && !mine ? "Anyone can finalize this claim once the proof is ready." :
        mine ? (claim ? "Step 2 of 2. Finalize this claim to confirm the transfer." :
        "Finalize in your wallet to record the result.") :
        "You can wait for the other wallet to finish. Finalizing for them is optional."}
        {" "}The wallet that finalizes pays testnet gas.</p>
    </div>
    <div className="stack-tight">
      <button type="button" className={mine ? "btn" : "btn secondary"} disabled={busy || !ready} onClick={() =>
        ready && run("Checking the pending operation…", async () => ready, id)}>
        Finalize {pending.operation.toLowerCase()}
      </button>
      {unavailable && <button type="button" className="link" onClick={() => proof.refetch()}>Check proof again</button>}
    </div>
  </section>;
}

function savedReceipt(storageKey: string) {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return;
    const [tx,id] = saved.split(":");
    if (/^0x[a-f0-9]{64}$/.test(tx)) {
      return { tx: tx as Hex, finish: id && /^\d{1,78}$/.test(id) ? BigInt(id) : undefined };
    }
  } catch { /* Storage is optional. Contract state is authoritative. */ }
}

function savedLinks(key: string): Hex[] {
  try {
    return (localStorage.getItem(key) ?? "").split(":").filter((tx): tx is Hex => /^0x[a-f0-9]{64}$/.test(tx));
  } catch { return []; }
}

export function Transactions({ session, children }: { session: Session; children: ReactNode }) {
  return <WalletTransactions key={session.project.address + ":" + session.account} session={session}>
    {children}
  </WalletTransactions>;
}

function WalletTransactions({ session, children }: { session: Session; children: ReactNode }) {
  const program = useProgram();
  const cache = useQueryClient();
  const running = useRef(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState(false);
  const { project } = session;
  const storageKey = "cb-tx:" + project.address + ":" + session.account;
  const [waiting,setWaiting] = useState(() => savedReceipt(storageKey));
  const [hash,setHash] = useState<Hex | undefined>(waiting?.tx);
  const historyKey = storageKey + ":history";
  const [links,setLinks] = useState(() => savedLinks(historyKey));
  const [failedLink,setFailedLink] = useState<Hex>();
  const unsaved = links[0];

  async function refresh() {
    await cache.invalidateQueries({ predicate: q => q.queryKey[1] === project.address &&
      ["program","award","operator","reports","balance","activity","reputation","wrapping","keys","case"].includes(String(q.queryKey[0])) });
  }
  // Only public transaction hashes survive a reload. Saving history never repeats a wallet call.
  function updateLinks(tx: Hex, saved: boolean) {
    const queue = new Set([...links, ...savedLinks(historyKey)]);
    queue.delete(tx);
    if (!saved) queue.add(tx);
    const next = Array.from(queue);
    try {
      if (next.length) localStorage.setItem(historyKey, next.join(":"));
      else localStorage.removeItem(historyKey);
    } catch {}
    return next;
  }
  async function remember(tx: Hex) {
    const queued = updateLinks(tx, false);
    try {
      await api(programApi(project, "receipts"), session.account, { hash: tx });
      setLinks(updateLinks(tx, true));
      setFailedLink(undefined);
    } catch {
      setLinks(queued);
      setFailedLink(tx);
    }
  }
  async function check(tx: Hex, finish?: bigint, recovering = false) {
    const receipt = await waitForReceipt(tx, recovering);
    setWaiting(undefined);
    try { if (savedReceipt(storageKey)?.tx === tx) localStorage.removeItem(storageKey); } catch {}
    if (receipt.status !== "success" || receipt.transactionHash !== tx) {
      throw new Notice("Transaction reverted or was replaced. Check BscScan before trying again.");
    }
    if (!receipt.to || ![project.address, token, underlying].some(address => isAddressEqual(receipt.to!, address)) ||
        !isAddressEqual(receipt.from, session.account)) throw new Notice("This receipt belongs to another wallet or program.");
    const result = finish !== undefined ? settlement(receipt, finish, project.address) : "Transaction confirmed.";
    setMessage(result);
    setError(finish !== undefined && !result.endsWith(" confirmed."));
    const events = parseEventLogs({
      abi: escrowAt(project.address).abi,
      logs: receipt.logs.filter(log => isAddressEqual(log.address, project.address)),
    });
    if (isAddressEqual(receipt.to, project.address) && events.some(log =>
      ["Finalized", "AwardAuthorized", "IntakeClosed","TriagerNominated","TriagerChanged","ReputationRecorded"].includes(log.eventName))) {
      await remember(tx);
      if (events.some(log => log.eventName.startsWith("Triager"))) {
        void cache.invalidateQueries({ queryKey: ["catalog"] });
      }
    }
    return true;
  }
  async function run(name: string, prepare: () => Promise<Call>, action?: bigint | "revoke") {
    if (running.current || waiting) return false;
    const finish = typeof action === "bigint" ? action : undefined;
    running.current = true;
    setBusy(true); setError(false); setHash(undefined); setMessage(name);
    try {
      const current = await api<Program>(programApi(project));
      if (project.version === 2 && (current.project?.triagerEpoch !== project.triagerEpoch ||
          current.project?.triager !== project.triager || current.project?.nominee !== project.nominee)) {
        throw new Notice("The triager assignment changed. Review the updated program before signing.");
      }
      if (finish !== undefined && current.pending?.id !== String(finish)) throw new Notice("Operation changed. Refreshing status.");
      if (finish === undefined && current.pending && action !== "revoke") {
        throw new Notice("Finalize the pending operation before continuing.");
      }
      const call = await prepare();
      setMessage("Confirm the transaction in your wallet…");
      const tx = await send(session, call);
      setHash(tx); setWaiting({ tx, finish }); setMessage("Waiting for three confirmations…");
      try { localStorage.setItem(storageKey, tx + (finish === undefined ? "" : ":" + finish)); } catch {}
      return await check(tx, finish);
    } catch (err) {
      setError(true); setMessage(errorLabel(err));
      return false;
    } finally {
      await refresh();
      running.current = false; setBusy(false);
    }
  }

  if (!program.data) return program.error ? <Retry retry={program.refetch}/> : <p role="status">Checking program…</p>;
  const pending = program.data.pending;
  return <Actions.Provider value={{ session, program: program.data, run, busy: busy || !!waiting || !!program.error }}>
    {program.error && <Retry retry={program.refetch}/>}
    {(message || waiting) && <div className="notice tx" role={error ? "alert" : "status"}>
      {!busy && !error && !waiting && <CircleCheck size={17}/>}
      <span className="grow">{message || "A transaction is awaiting confirmation."}</span>
      {hash && <a href={explorer + "/tx/" + hash} rel="noreferrer" target="_blank" className="link"><code>{short(hash)}</code><ExternalLink size={15}/></a>}
      {waiting && !busy && <button type="button" className="link" onClick={async () => {
        setBusy(true); setError(false);
        try { await check(waiting.tx, waiting.finish, true); }
        catch (err) { setMessage(errorLabel(err)); setError(true); }
        finally { await refresh(); setBusy(false); }
      }}>Check receipt</button>}
    </div>}
    {unsaved && <div className="notice between" role="status">
      <div className="grow">
        {failedLink && <p>Could not save <code>{short(failedLink)}</code>. The transaction is already confirmed.</p>}
        <p>Save the activity link for <code>{short(unsaved)}</code> without resending funds.
          {links.length > 1 && <> {links.length} links are waiting.</>}</p>
      </div>
      <button className="link" disabled={busy} type="button" onClick={async () => {
        setBusy(true);
        try { await remember(unsaved); await refresh(); } finally { setBusy(false); }
      }}>Retry saving link</button>
    </div>}
    {pending && <PendingOperation key={pending.id} pending={pending} waiting={!!waiting}/>}
    {children}
  </Actions.Provider>;
}

export function useAward(id: Hex, expected: Address, enabled = true) {
  const escrow = escrowAt(useProject().address);
  return useQuery({
    queryKey: ["award", escrow.address, id, expected], refetchInterval: 15_000, enabled,
    queryFn: async (): Promise<Award> => {
      const [status, recipient] = await chain.multicall({ allowFailure: false, contracts: [
        { ...escrow, args: [id], functionName: "statusOf" },
        { ...escrow, args: [id], functionName: "recipientOf" },
      ] });
      if (!statuses[status] || (status > 0 && !isAddressEqual(expected, recipient))) throw new Notice("Unexpected recipient.");
      return { id, state: statuses[status], recipient };
    },
  });
}

export function Reveal({ label, id, kind, onValue }: {
  label: string; id?: Hex; kind: "balance" | "available" | "awardAmount" | "awardTransferred" | "reputation";
  onValue?: (value: string | null) => void;
}) {
  const { session, program } = useActions();
  const escrow = escrowAt(session.project.address);
  const [result,setResult] = useState<string | null>(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(false);
  const [source,setSource] = useState<Hex>();
  const handle = useQuery({
    queryKey: ["balance", escrow.address, session.account, kind, id ?? ""],
    queryFn: async () => {
      if (kind === "available") return chain.readContract({ ...escrow, functionName: "available" });
      if (kind === "reputation") return chain.readContract({ ...escrow, functionName: "reputation", args: [session.account] });
      if (kind === "balance") return chain.readContract({
        address: token, abi: tokenAbi, functionName: "confidentialBalanceOf", args: [session.account],
      });
      return chain.readContract({ ...escrow, functionName: kind, args: [id!] });
    },
    refetchInterval: 15_000,
  });
  const shown = result !== null && source === handle.data && !handle.error;
  useEffect(() => { onValue?.(shown ? result : null); }, [onValue, result, shown]);
  async function click() {
    if (shown) { setResult(null); return; }
    setLoading(true); setError("");
    try {
      const value = await handle.refetch({throwOnError: true});
      const key = value.data!;
      const amount = key === zeroHash ? 0n : await withZama(session, sdk => sdk.decryptAmount(key, kind === "reputation" ? 128 : 64),
        kind === "balance" ? token : escrow.address);
      setSource(key); setResult(display(amount));
    } catch (err) { setError(revealError(err)); }
    finally { setLoading(false); }
  }
  return <div className="balance">
    <div className="between"><div><span className="subtle">{label}</span>
      <strong>{shown ? result + " cUSDCMock" : <><LockKeyhole size={15}/>••••••</>}</strong></div>
      <button className="btn secondary" type="button" disabled={loading || (!shown && !!program.pending)} onClick={click}
        aria-label={(shown ? "Hide " : "Reveal ") + label.toLowerCase()}>
        {shown ? <EyeOff size={16}/> : <Eye size={16}/>}{loading ? "Decrypting…" : shown ? "Hide" : "Reveal"}
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}
