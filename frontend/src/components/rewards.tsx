"use client";
import { useState } from "react";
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
import { Empty, Retry, USDC } from "./common";
import { useReports } from "./reports";
import { Reveal, Transactions, useActions, useAward } from "./transactions";
import { AuthGate, type Session } from "./wallet";

export function Amount({ label, value, onChange, cap, max }: {
  label: string; value: string; onChange: (v: string) => void; cap?: string; max?: string | null;
}) {
  return <div className="stack-tight">
    <label>{label}<span className="currency">
      <span className="unit"><USDC/>cUSDC</span>
      <input inputMode="decimal" autoComplete="off" placeholder="0.00" maxLength={21}
        aria-label={label} value={value} onChange={e => onChange(e.target.value)} required/>
    </span></label>
    <div className="between"><small>Up to six decimal places{cap ? ". Maximum " + cap + " cUSDC." : "."}</small>
      {max && max !== "0" && <button type="button" className="link" onClick={() => onChange(max)}>Use max</button>}</div>
  </div>;
}
export function validAmount(value: string, cap?: string) {
  try { return (!cap || parseAmount(value) <= parseAmount(cap)) && parseAmount(value) > 0n; }
  catch { return false; }
}
function Reserve({ id }: { id: Hex }) {
  const { run, busy, program, session } = useActions();
  const [value, setValue] = useState("");
  const valid = validAmount(value, program.cap);
  if (!reviewOpen(program)) return null;
  return <form className="stack" onSubmit={async event => {
    event.preventDefault();
    if (!valid || busy) return;
    const sent = await run("Encrypting the reward with Zama…", () =>
      withZama(session, sdk => sdk.prepareReservation(id, value)));
    if (sent) setValue("");
  }}>
    <Amount label="Reward amount" value={value} cap={program.cap} onChange={setValue}/>
    {value && !valid && <p role="alert">Enter a positive amount within the reward limit.</p>}
    <button className="btn" disabled={!valid || busy || !!program.pending}>Reserve reward</button>
  </form>;
}

const payouts = [browserDemo, manifest] as const;

function RewardItem({ id, researcher, sponsor, report }: {
  id: Hex; researcher: Address; sponsor: boolean; report?: Report;
}) {
  const { run, busy, program, session } = useActions();
  const escrow = escrowAt(session.project.address);
  const award = useAward(id, researcher);
  if (award.error) return <Retry retry={award.refetch} text={errorLabel(award.error)} />;
  if (!award.data) return <p role="status">Checking reward {short(id)}…</p>;
  const { state } = award.data;
  const renew = !sponsor && state === "Awaiting authorization" && reviewOpen(program) &&
    report?.consentDeadline !== undefined && report.consentDeadline <= program.timestamp;
  const retry = state === "Reconcile" && session.project.version === 2;
  const proof = report?.paymentHash ??
    payouts.find(entry => entry.vault === escrow.address && entry.awardId === id)?.transactions.finalizeClaim;
  return <section className="panel stack">
    <div className="between"><h3>{report ? "Report " + report.id.slice(0,8) :
      id === browserDemo.awardId ? "Browser payout" : "Sandbox payout"}</h3>
      <span className={"status" + (state === "Paid" || state === "Reserved" ? " positive" : "")}>{state}</span></div>
    <span className="subtle">Reward <code>{short(id)}</code> · Recipient <code>{short(researcher)}</code></span>
    <PaymentProgress award={award.data} program={program} project={session.project}
      role={sponsor ? "sponsor" : "researcher"} expired={renew}/>
    {renew && <Link className="link" href={programPath(session.project,"reports")}>Renew consent in My reports</Link>}
    {sponsor && ["Eligible","Needs revision"].includes(state) && <Reserve id={id}/>}
    {(state === "Reserved" || retry) && <>
      <Reveal id={id} kind="awardAmount" label="Reserved reward"/>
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

export function RewardList({ session, sponsor = false }: { session: Session; sponsor?: boolean }) {
  const reports = useReports(session, sponsor ? "funding" : "rewards");
  const demoWallet = session.project.address === sandbox.address &&
    (sponsor || isAddressEqual(manifest.accounts.recipient as Address, session.account));
  const accepted = reports.data?.filter(r => isAccepted(r.state)) ?? [];
  const extra = demoWallet ? payouts.filter(entry => !accepted.some(r => r.awardId === entry.awardId)) : [];
  return <>
    <div className="between"><h2>{sponsor ? "Reward allocations" : "Your rewards"}</h2>
      <button className="link" onClick={() => reports.refetch()} disabled={reports.isFetching}><RefreshCw size={15}/>Refresh</button>
    </div>
    {reports.error ? <Retry retry={reports.refetch} text={errorLabel(reports.error)}/> :
      reports.isPending ? <p role="status">Fetching reports…</p> :
      !extra.length && !accepted.length ? <Empty title="No eligible reports" action={!sponsor &&
        <Link href={programPath(session.project,"reports")} className="btn secondary">View my reports</Link>}>Accepted reports appear here after review.</Empty> :
      accepted.map(r => <RewardItem key={r.id} report={r} researcher={r.author} sponsor={sponsor} id={r.awardId}/>)}
    {!reports.isPending && extra.map(entry => <RewardItem key={entry.awardId} id={entry.awardId as Hex}
      researcher={manifest.accounts.recipient as Address} sponsor={sponsor}/>)}
  </>;
}
export function RewardsPage() {
  return <div className="page narrow stack">
    <h1>Rewards</h1>
    <ProgramSwitcher page="rewards"/>
    <AuthGate>{session => <Transactions session={session}>
      <Reveal kind="balance" label="Wallet balance" />
      {session.project.version === 2 && <div className="stack-tight">
        <Reveal kind="reputation" label="Private earnings"/>
        <p className="subtle">Your reputation includes only paid rewards you choose to count for this program.</p>
      </div>}
      <RewardList session={session}/>
    </Transactions>}</AuthGate>
  </div>;
}
