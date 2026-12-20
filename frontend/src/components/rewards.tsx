"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { encodeFunctionData, isAddressEqual, type Address, type Hex } from "viem";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { parseAmount } from "@chain/src/input";
import manifest from "@chain/deployments/bsc-testnet.json";
import browserDemo from "@chain/deployments/bsc-web.json";
import { errorLabel } from "@/lib/api";
import { withZama } from "@/lib/transactions";
import { accepted as isAccepted, escrowAt, explorer, programPath, reviewOpen, sandbox, short, type Report } from "@shared/program";
import { Reputation } from "./escrow-tools";
import { PaymentProgress } from "./payment-progress";
import { ProgramSwitcher } from "./program-switcher";
import { Dialog, Empty, Retry, USDC } from "./common";
import { useLinkedReport, useReports } from "@/lib/use-reports";
import { Reveal, Transactions, useActions, useAward } from "./transactions";
import { AuthGate, type Session } from "./wallet";

export function Amount({ label, value, onChange, cap, max, name, error }: {
  name?: string; error?: string;
  label: string; value: string; onChange: (v: string) => void; cap?: string; max?: string | null;
}) {
  return <div className="stack-tight">
    <label>{label}<span className="currency">
      <span className="unit"><USDC/>cUSDCMock</span>
      <input inputMode="decimal" autoComplete="off" placeholder="0.00" maxLength={21}
        name={name} aria-invalid={error ? true : undefined} aria-describedby={error && name ? name+"-error" : undefined}
        aria-label={label} value={value} onChange={e => onChange(e.target.value)} required/>
    </span></label>
    {error && <small id={name+"-error"} role="alert">{error}</small>}
    <div className="between"><small>Up to six decimal places{cap ? ". Maximum " + cap + " cUSDCMock." : "."}</small>
      {max && max !== "0" && <button type="button" className="link" onClick={() => onChange(max)}>Use max</button>}</div>
  </div>;
}
export function validAmount(value: string, cap?: string) {
  try { return (!cap || parseAmount(value) <= parseAmount(cap)) && parseAmount(value) > 0n; }
  catch { return false; }
}
export const ReservationDrafts = createContext<{
  amounts: Record<string,string>; update: (key:string,value:string)=>void;
} | null>(null);
function Reserve({ id, researcher, report }: { id: Hex; researcher: Address; report?: Report }) {
  const { run, busy, program, session } = useActions();
  const { amounts, update } = useContext(ReservationDrafts)!;
  const key = report?.id ?? id + ":" + researcher;
  const value = amounts[key] ?? "";
  const setValue = (next:string) => update(key,next);
  const [review, setReview] = useState("");
  const valid = validAmount(value, program.cap);
  if (!reviewOpen(program)) return null;
  async function confirm() {
    if (!valid || review !== value || busy || program.pending) return;
    setReview("");
    const sent = await run("Encrypting the reward with Zama…", () =>
      withZama(session, sdk => sdk.prepareReservation(id, review)));
    if (sent) setValue("");
  }
  return <><form className="stack" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    if (valid && !busy && !program.pending) setReview(value);
  }}>
    <Amount label="Reward amount" value={value} cap={program.cap} onChange={setValue}/>
    {value && !valid && <p role="alert">Enter a positive amount within the reward limit.</p>}
    {program.pending && <p>Wait for the pending {program.pending.operation.toLowerCase()} to finish before reserving funds.</p>}
    <button className="btn" disabled={!valid || busy || !!program.pending}>Review reservation</button>
  </form>
  {review && <Dialog title="Reserve this reward?" close={() => setReview("")}>
    <div className="stack-tight">
      <small>{session.project.title} · {report ? "Report " + report.id.slice(0,8) : "Reward " + short(id)}</small>
      <strong>{review} cUSDCMock</strong>
      <span>Recipient</span><code>{researcher}</code>
    </div>
    <p>Check the recipient and amount before signing. Once reserved, the amount cannot be edited.</p>
    {program.pending && <p role="status">A new operation is pending. Wait for it to finish.</p>}
    <div className="row">
      <button className="btn secondary" data-initial-focus onClick={() => setReview("")}>Cancel</button>
      <button className="btn" disabled={busy || !valid || !!program.pending || review !== value}
        onClick={confirm}>Reserve reward</button>
    </div>
  </Dialog>}</>;
}

const payouts = [browserDemo, manifest] as const;

function RewardItem({ id, researcher, sponsor, report, selected }: {
  id: Hex; researcher: Address; sponsor: boolean; report?: Report; selected?: boolean;
}) {
  const { run, busy, program, session } = useActions();
  const escrow = escrowAt(session.project.address);
  const award = useAward(id, researcher);
  const panel = useRef<HTMLElement>(null);
  const loaded = !!award.data && !award.error;
  useEffect(() => {
    if (selected && loaded) {
      panel.current?.scrollIntoView({block:"start"});
      panel.current?.focus({preventScroll:true});
    }
  }, [selected,loaded]);
  if (award.error) return <Retry retry={award.refetch} text={errorLabel(award.error)} />;
  if (!award.data) return <p role="status">Checking reward {short(id)}…</p>;
  const { state } = award.data;
  const renew = !sponsor && state === "Awaiting authorization" && reviewOpen(program) &&
    report?.consentDeadline !== undefined && report.consentDeadline <= program.timestamp;
  const retry = state === "Reconcile" && session.project.version === 2;
  const proof = report?.paymentHash ??
    payouts.find(entry => entry.vault === escrow.address && entry.awardId === id)?.transactions.finalizeClaim;
  return <section className="panel stack" ref={panel} tabIndex={-1} data-selected={selected}
    id={report && "report-" + report.id}>
    <div className="between"><h3>{report ? "Report " + report.id.slice(0,8) :
      id === browserDemo.awardId ? "Browser payout" : "Sandbox payout"}</h3>
      <span className={"status" + (state === "Paid" || state === "Reserved" ? " positive" : "")}>{state}</span></div>
    <span className="subtle">Reward <code>{short(id)}</code> · Recipient <code>{short(researcher)}</code></span>
    <PaymentProgress award={award.data} program={program} project={session.project}
      role={sponsor ? "sponsor" : "researcher"} expired={renew}/>
    {renew && <Link className="link" href={programPath(session.project,"reports") + "#report-" + report.id}>Renew consent in My reports</Link>}
    {sponsor && ["Eligible","Needs revision"].includes(state) && <Reserve id={id} researcher={researcher} report={report}/>}
    {(state === "Reserved" || retry) && <>
      <Reveal id={id} kind="awardAmount" label="Reserved reward"/>
      {!sponsor && <p className="subtle" role="status">{program.pending ?
        program.pending.operation === "Claim" && program.pending.award === id ?
          "Your claim is already pending. Use Finalize claim above when the proof is ready." :
          "Waiting for a pending " + program.pending.operation.toLowerCase() + " in this program. Your funds remain reserved. You can wait here." :
        "Step 1 of 2. Start the claim, then finalize it when the proof is ready. Both transactions cost testnet gas."}</p>}
      {!sponsor && <button className="btn" disabled={busy || !!program.pending}
        onClick={() => run("Checking your claim…", async () => ({
          to: escrow.address, data: encodeFunctionData({ abi: escrow.abi, functionName: "claim", args: [id] }),
        }))}>{retry ? "Claim remaining reward" : "Claim reward"}</button>}
    </>}
    {(state === "Paid" || state === "Reconcile") && <Reveal id={id} kind="awardTransferred" label="Transferred reward"/>}
    {state === "Paid" && proof && <a className="link proof" target="_blank" rel="noreferrer"
      href={explorer + "/tx/" + proof}>View payment on BscScan <ArrowUpRight size={16}/></a>}
    {state === "Paid" && !sponsor && session.project.version === 2 && <Reputation id={id}/>}
  </section>;
}

export function RewardList({ session, sponsor = false, selectedId, onShowAll }: {
  session: Session; sponsor?: boolean; selectedId?: string; onShowAll?: () => void;
}) {
  const reports = useReports(session, sponsor ? "funding" : "rewards");
  const cache = useQueryClient();
  const [checking,setChecking] = useState(false);
  const linked = useLinkedReport(session.project,"rewards");
  const target = sponsor ? selectedId : linked;
  function showAllRewards() {
    onShowAll?.();
    if (!sponsor && window.location.hash.startsWith("#report-")) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      window.dispatchEvent(new Event("hashchange"));
    }
  }
  async function refresh() {
    setChecking(true);
    try {
      await Promise.all([reports.refetch(), ...["program","award","finalize","balance"].map(name =>
        cache.invalidateQueries({queryKey:[name,session.project.address]}))]);
    } finally { setChecking(false); }
  }
  const demoWallet = session.project.address === sandbox.address &&
    (sponsor || isAddressEqual(manifest.accounts.recipient as Address, session.account));
  const accepted = reports.data?.filter(r => isAccepted(r.state)) ?? [];
  const extra = demoWallet ? payouts.filter(entry => !accepted.some(r => r.awardId === entry.awardId)) : [];
  return <>
    <div className="between"><h2>{sponsor ? "Reward allocations" : "Your rewards"}</h2>
      <button className="link" onClick={refresh} disabled={checking || reports.isFetching}><RefreshCw size={15}/>Refresh</button>
    </div>
    {sponsor && <Reveal kind="available" label="Available balance"/>}
    {target && !reports.isPending && !reports.error && <div className="between">
      <p role="status">{accepted.some(r => r.id === target) ? "Showing the selected report." :
        "This report has no visible reward in " + session.project.title + "."}</p>
      <button className="link" onClick={showAllRewards}>Show all rewards</button>
    </div>}
    {reports.error ? <Retry retry={reports.refetch} text={errorLabel(reports.error)}/> :
      reports.isPending ? <p role="status">Fetching reports…</p> :
      !target && !extra.length && !accepted.length ? <Empty title="No eligible reports" action={!sponsor &&
        <Link href={programPath(session.project,"reports")} className="btn secondary">View my reports</Link>}>
        Accepted reports for {session.project.title} appear here after review. You can switch programs above.</Empty> :
      accepted.filter(r => !target || target === r.id).map(r =>
        <RewardItem key={r.id} report={r} researcher={r.author} sponsor={sponsor} id={r.awardId} selected={target === r.id}/>)}
    {!target && !reports.isPending && extra.map(entry => <RewardItem key={entry.awardId} id={entry.awardId as Hex}
      researcher={manifest.accounts.recipient as Address} sponsor={sponsor}/>)}
  </>;
}
export function RewardsPage() {
  return <div className="page narrow stack">
    <div className="between"><h1>Rewards</h1><Link className="link" href="/dashboard">All my programs</Link></div>
    <ProgramSwitcher page="rewards"/>
    <AuthGate>{session => <Transactions session={session}>
      <Reveal kind="balance" label="Wallet balance" />
      {session.project.version === 2 && <div className="stack-tight" id="reputation">
        <Reveal kind="reputation" label="Private earnings"/>
        <p className="subtle">Your reputation includes only paid rewards you choose to count for this program.</p>
      </div>}
      <RewardList session={session}/>
    </Transactions>}</AuthGate>
  </div>;
}
