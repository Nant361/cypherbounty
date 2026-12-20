"use client";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { encodeFunctionData } from "viem";
import type { PrivateKey } from "openpgp";
import { ChevronDown, ChevronUp, LockKeyhole, RefreshCw } from "lucide-react";
import { api, errorLabel } from "@/lib/api";
import { signConsent } from "@/lib/consent";
import { accepted as isAccepted, escrowAt, programApi, programPath, reviewOpen, short, type Report, type Review } from "@shared/program";
import { downloadEvidence } from "@/lib/evidence";
import { useProgram, useProject } from "@/lib/use-program";
import { useLinkedReport, useReports } from "@/lib/use-reports";
import { ProgramSwitcher } from "./program-switcher";
import type { Content } from "@/lib/seal";
import { Dialog, Retry, Empty } from "./common";
import { IntakeGate } from "./intake";
import { KeyGate } from "./report-key";
import { DraftResume, useSavedDraft } from "./draft-resume";
import { PaymentProgress, RewardTerms } from "./payment-progress";
import { Handoff, ReviewDetails } from "./review";
import { AuthGate, type Session } from "./wallet";
import { useActions, useAward } from "./transactions";

function Authorization({ report }: { report: Report }) {
  const project = useProject();
  const escrow = escrowAt(project.address);
  const { program, run, busy } = useActions();
  const award = useAward(report.awardId, report.author);
  const consent = report.consent!;
  if (award.error) return <Retry retry={award.refetch} />;
  if (!award.data) return <p role="status">Checking authorization…</p>;
  const expired = consent.deadline <= program.timestamp;
  const progress = <PaymentProgress award={award.data} program={program} project={project} role="triager" expired={expired}/>;
  if (award.data.state !== "Awaiting authorization" || !reviewOpen(program) || expired) return <>
    <p>Reward status · {award.data.state}</p>{progress}
  </>;
  return <div className="stack">
    {progress}
    <p>Confirm the recipient before {new Date(consent.deadline * 1000).toLocaleString("en-GB", { timeZoneName: "short" })}.
      The reward reference and wallet will be public.</p>
    <code>{report.author}</code>
    <button className="btn" disabled={busy || !!program.pending} onClick={() => run("Checking consent…", async () => ({
      to: escrow.address, data: encodeFunctionData({ abi: escrow.abi, functionName: "authorizeAward",
        args: [report.awardId, report.author, BigInt(consent.nonce), BigInt(consent.deadline), consent.signature] }),
    }))}>Authorize reward</button>
  </div>;
}

function Renewal({ report, busy, renew }: { report: Report; busy: boolean; renew: () => void }) {
  const project = useProject();
  const program = useProgram();
  // Unreviewed reports have no onchain reward. Keep their random references out of RPC requests.
  const accepted = isAccepted(report.state);
  const award = useAward(report.awardId, report.author, accepted);
  if (program.error) return <Retry retry={program.refetch}/>;
  if (!program.data) return <p role="status">Checking review window…</p>;
  if (!reviewOpen(program.data)) return <p>The review window has ended.</p>;
  if (accepted) {
    if (award.error) return <Retry retry={award.refetch} text={errorLabel(award.error)}/>;
    if (!award.data) return <p role="status">Checking authorization…</p>;
    if (award.data.state !== "Awaiting authorization") return <p>Reward status · {award.data.state}</p>;
  }
  return <>
    <RewardTerms project={project}/>
    <button className="btn secondary" disabled={busy} onClick={renew}>Renew expired consent</button>
  </>;
}

const decisions = {
  Accepted: { title: "Accept this report?", action: "Confirm acceptance",
    detail: "You can then authorize a reward. The customer decides how much to reserve." },
  Duplicate: { title: "Mark this report as a duplicate?", action: "Confirm duplicate",
    detail: "The researcher will see Duplicate. This report will no longer qualify for a reward." },
  Rejected: { title: "Reject this report?", action: "Confirm rejection",
    detail: "The researcher will see Rejected. This report will no longer qualify for a reward." },
} as const;

function ConsentHint({ report }: { report: Report }) {
  const accepted = isAccepted(report.state);
  const award = useAward(report.awardId, report.author, accepted);
  if (accepted && (award.error || award.data?.state !== "Awaiting authorization")) return null;
  return <small className="action-hint">Needs action · Renew consent</small>;
}

function EndedReward({ report }: { report: Report }) {
  const award = useAward(report.awardId,report.author);
  if (award.error || !award.data) return <p>Check Rewards for any existing reservation.</p>;
  return ["Awaiting authorization","Eligible","Needs revision"].includes(award.data.state) ?
    <p>The reservation window has ended. This report was accepted without a reward.</p> :
    <p>Reward status · {award.data.state}</p>;
}

function ReportRow({ report, secret, session, inbox, checkedAt, linked, onDecision, hint }: {
  report: Report; secret: PrivateKey; session: Session; inbox: boolean; checkedAt: number; linked: boolean;
  onDecision?: () => void; hint?: string;
}) {
  const program = useProgram();
  const verified = !!program.data && !program.error;
  const canRenew = verified && reviewOpen(program.data!);
  const deadline = program.data?.phase === "Intake closed" ?
    new Date(program.data.refundAfter * 1000).toLocaleString("en-GB",{timeZoneName:"short"}) : undefined;
  const trigger = useRef<HTMLButtonElement>(null);
  const [pendingRead,setPendingRead] = useState(linked ? report : undefined);
  const focusLinkedReport = useRef(!!pendingRead);
  const [clear,setClear] = useState<Content>();
  const [decision,setDecision] = useState<{ state: keyof typeof decisions; revision?: number; withoutReward?: boolean }>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const cache = useQueryClient();
  const { project, account } = session;
  useEffect(() => {
    if (!pendingRead) return;
    const selected = pendingRead;
    let active = true;
    async function read() {
      const { openReport } = await import("@/lib/seal");
      const detail = selected.ciphertext ? selected : await api<Report>(programApi(project,
        "reports/" + selected.id + "?view=" + (inbox ? "inbox" : "mine")), account);
      const content = await openReport(detail, secret, project);
      if (active) setClear(content);
    }
    void read().catch(err => { if (active) setError(errorLabel(err)); })
      .finally(() => { if (active) setPendingRead(undefined); });
    return () => { active = false; };
  }, [pendingRead, secret, project, account, inbox]);
  useEffect(() => {
    if (pendingRead || !focusLinkedReport.current) return;
    focusLinkedReport.current = false;
    if (window.location.hash !== "#report-" + report.id) return;
    trigger.current?.scrollIntoView({block:"start"});
    trigger.current?.focus({preventScroll:true});
  }, [pendingRead, report.id]);
  async function act(fn: () => Promise<void>) {
    setBusy(true); setError("");
    try { await fn(); }
    catch (err) { setError(errorLabel(err)); }
    finally { setBusy(false); }
  }
  async function change(route: string, data: unknown) {
    await api(programApi(session.project, "reports/" + report.id + "/" + route), session.account, data);
    if (route === "decision") onDecision?.();
    await Promise.all(["reports","case"].map(name => cache.invalidateQueries({queryKey:[name,session.project.address]})));
  }
  function decide(state: Review, revision = report.revision) {
    setDecision(undefined);
    return act(async () => {
      if (state !== "Accepted") return change("decision", { state, revision });
      const latest = await program.refetch();
      if (!latest.data || latest.error || reviewOpen(latest.data) === !!decision?.withoutReward) {
        setError("The reservation window changed or could not be verified. Review the terms again.");
        return;
      }
      try { await change("decision", { state, revision, withoutReward: !!decision?.withoutReward }); }
      catch (err) { void program.refetch(); throw err; }
    });
  }
  const reference = "Report " + report.id.slice(0,8);
  const expired = !inbox && !["Rejected","Duplicate"].includes(report.state) &&
    report.consent && report.consent.deadline * 1000 <= checkedAt;
  const confirmation = decision && (decision.state === "Accepted" && decision.withoutReward ? {
    title:"Accept without a reward?", action:"Confirm without reward",
    detail:"The reservation window has ended. This decision records the finding only. No reward can be authorized or reserved.",
  } : decisions[decision.state]);
  const changed = decision?.state === "Accepted" && (!verified || canRenew === decision.withoutReward);
  return <li id={"report-" + report.id}>
    <button className="item" ref={trigger} aria-expanded={!!clear} disabled={busy || !!pendingRead} onClick={() => {
      setError("");
      if (clear) setClear(undefined);
      else setPendingRead(report);
    }}>
      <LockKeyhole size={19}/><span className="grow"><strong>{reference}</strong>
        <small>{new Date(report.created).toLocaleDateString("en-GB")} · {short(report.author)}</small>
        {hint && <small className="action-hint">{hint}</small>}
        {!inbox && report.needsHandoff && <small className="action-hint">Needs action · New triager</small>}
        {expired && canRenew && <ConsentHint report={report}/>}
        {(busy || pendingRead) && <small role="status">{busy ? "Saving…" : "Decrypting…"}</small>}
      </span>
      <span className={"status" + (isAccepted(report.state) ? " positive" : "")}>{report.state}</span>
      {clear ? <ChevronUp size={17}/> : <ChevronDown size={17}/>}
    </button>
    {clear && <div className="details stack">
      <div><h3>{clear.title}</h3><p>{clear.scope} · {clear.severity} severity</p></div>
      <div><strong>Description</strong><p className="multiline">{clear.description}</p></div>
      <div><strong>Expected behavior</strong><p className="multiline">{clear.expected}</p></div>
      {!!clear.files?.length && <div className="stack-tight"><strong>Encrypted evidence</strong>
        <p>Only download files you trust. Decrypted copies stay on this device.</p>
        {clear.files.map((file,index) => <button className="link" key={index}
          onClick={() => downloadEvidence(file)}>Download {file.name}</button>)}</div>}
      {!inbox && report.needsHandoff && <Handoff session={session} report={report} secret={secret} clear={clear}/>}
      {inbox && report.state === "Submitted" &&
        <button className="btn" disabled={busy} onClick={() => decide("In review")}>Start review</button>}
      {inbox && report.state === "In review" && <>
        {!verified ? <Retry retry={program.refetch} text="Check the reservation window before accepting."/> :
          <p>{canRenew ? "Only the customer can reserve funds after you authorize the researcher’s wallet." :
            "The reservation window has ended. You can record acceptance without a reward."}
            {deadline && " Reservation deadline · " + deadline}</p>}
        <div className="row">
          <button className="btn" disabled={busy || !verified} onClick={() => setDecision({
            state:"Accepted",revision:report.revision,withoutReward:!canRenew,
          })}>{verified && !canRenew ? "Accept without reward" : "Accept report"}</button>
          <button className="btn secondary" disabled={busy} onClick={() => setDecision({state:"Duplicate",revision:report.revision})}>Mark duplicate</button>
          <button className="btn secondary" disabled={busy} onClick={() => setDecision({state:"Rejected",revision:report.revision})}>Reject</button>
        </div>
        {decision && confirmation && <Dialog title={confirmation.title} close={() => setDecision(undefined)}>
          <div className="stack-tight"><small>{project.title} · {reference}</small><strong>{clear.title}</strong></div>
          {changed ? <p role="alert">The reservation window changed. Cancel and review the updated terms.</p> :
            <p>{confirmation.detail} This decision is final.</p>}
          {decision.state === "Accepted" && deadline && <small>Reservation deadline · {deadline}</small>}
          <div className="row">
            <button className="btn secondary" data-initial-focus onClick={() => setDecision(undefined)}>Cancel</button>
            <button className={decision.state === "Accepted" ? "btn" : "btn danger"} disabled={busy || changed}
              onClick={() => decide(decision.state, decision.revision)}>{confirmation.action}</button>
          </div>
        </Dialog>}
      </>}
      {inbox && isAccepted(report.state) && <Authorization report={report}/>}
      {!inbox && isAccepted(report.state) && verified && !canRenew && <EndedReward report={report}/>}
      {expired && (!isAccepted(report.state) || canRenew) &&
        <Renewal report={report} busy={busy} renew={() => act(async () =>
          change("consent", await signConsent(session, report.awardId)))}/>}
      {!inbox && isAccepted(report.state) &&
        <Link className="btn secondary" href={programPath(project, "rewards") + "#report-" + report.id}>Check rewards</Link>}
      <ReviewDetails session={session} report={report} secret={secret} inbox={inbox} canRecommend={canRenew}/>
    </div>}
    {error && <p className="feedback" role="alert">{error}</p>}
  </li>;
}

const inboxFilters = ["All", "New", "In review", "Resolved"] as const;
export type InboxFilter = typeof inboxFilters[number];

export function inboxGroup(state: Review) {
  return state === "Submitted" ? "New" : state === "In review" ? "In review" : "Resolved";
}

export function InboxReports({ reports, session, secret, initialFilter, hint }: {
  reports: Report[]; session: Session; secret: PrivateKey; initialFilter?: InboxFilter;
  hint?: (report: Report) => string;
}) {
  // Follow a decision into its new filter so the open report and feedback editor stay mounted.
  const [selection, setSelection] = useState<InboxFilter | { id: string }>(initialFilter ?? "All");
  const followed = typeof selection !== "string" && reports.find(report => report.id === selection.id);
  const filter = typeof selection === "string" ? selection : followed ? inboxGroup(followed.state) : "All";
  const rows = filter === "All" ? reports : reports.filter(report => inboxGroup(report.state) === filter);
  return <>
    {initialFilter && <div className="tabs" role="group" aria-label="Filter reports">
      {inboxFilters.map(name => <button type="button" key={name} aria-pressed={name === filter}
        onClick={() => setSelection(name)}>{name}</button>)}
    </div>}
    {rows.length ? <ul className="items reports">{rows.map(report =>
      <ReportRow key={report.id} linked={false} secret={secret} session={session} report={report} inbox
        checkedAt={0} hint={hint?.(report)} onDecision={filter === "All" ? undefined : () => setSelection({ id: report.id })}/>
    )}</ul> :
      <Empty title={filter === "Resolved" ? "No resolved reports" : filter === "New" ? "No new reports" : "No reports in review"}
        action={<button type="button" className="btn secondary" onClick={() => setSelection("All")}>Show all reports</button>}>
        Check the full inbox for other reports.
      </Empty>}
  </>;
}

function ReportList({ session }: { session: Session }) {
  const reports = useReports(session, "mine");
  const linked = useLinkedReport(session.project,"reports");
  const saved = useSavedDraft(session.project.address,session.account);
  const program = useProgram();
  const cache = useQueryClient();
  const [checking,setChecking] = useState(false);
  const { project } = session;
  async function refresh() {
    setChecking(true);
    try {
      await Promise.all([reports.refetch(), program.refetch(), cache.invalidateQueries({
        queryKey: ["keys", project.address, session.account, project.triagerEpoch],
      })]);
    } finally { setChecking(false); }
  }
  if (reports.error) return <Retry retry={reports.refetch} text={errorLabel(reports.error)}/>;
  if (!reports.data) return <p role="status">Loading encrypted reports…</p>;
  if (!reports.data.length && saved !== null) return <p>No submitted reports in {project.title} yet.</p>;
  if (!reports.data.length) return <IntakeGate><Empty title="No reports yet"
    action={<Link className="btn" href={programPath(project, "submit")}>Submit report</Link>}>
    This wallet has no reports in {project.title}. You can switch programs above.
  </Empty></IntakeGate>;
  return <KeyGate session={session}>{secret => <>
    <div className="between"><h2>Encrypted reports</h2>
      <button className="link" onClick={refresh} disabled={checking || reports.isFetching}><RefreshCw size={15}/>Refresh</button>
    </div>
    <ul className="items reports">{reports.data.map(report =>
      <ReportRow key={report.id + (report.id === linked ? "-linked" : "")} linked={report.id === linked}
        secret={secret} session={session} report={report}
        inbox={false} checkedAt={reports.dataUpdatedAt} />)}</ul>
  </>}</KeyGate>;
}
export function ReportsPage() {
  return <div className="page narrow stack">
    <div className="between"><h1>My reports</h1><Link className="link" href="/dashboard">All my programs</Link></div>
    <ProgramSwitcher page="reports"/>
    <AuthGate>{session => <><DraftResume session={session}/><ReportList session={session}/></>}</AuthGate>
  </div>;
}

export function SponsorReviews({session, onReviewReward, onLock}: {
  session: Session; onReviewReward: (id: string,amount?:string) => void; onLock: () => void;
}) {
  const reports = useReports(session,"funding");
  const {program} = useActions();
  const [active,setActive] = useState<string>();
  return <>
    <div className="stack-tight"><h2>Accepted reports</h2>
      <p>Read recommendations, record fixes and approve redacted summaries. Technical reports stay with researchers and triagers.</p>
    </div>
    <KeyGate session={session} onLock={onLock}>{secret => reports.error ?
      <Retry retry={reports.refetch} text={errorLabel(reports.error)}/> :
      !reports.data ? <p>Loading accepted reports…</p> : !reports.data.length ?
        <Empty title="Ready for review">Accepted reports will appear here. Your key can receive private recommendations.</Empty> :
        <ul className="items reports">{reports.data.map(report =>
          <li key={report.id}>
            <button className="item" aria-expanded={active === report.id}
              onClick={() => setActive(active === report.id ? undefined : report.id)}>
              <LockKeyhole size={19}/><span className="grow"><strong>Report {report.id.slice(0,8)}</strong>
                <small>{new Date(report.created).toLocaleDateString("en-GB")} · {short(report.author)}</small></span>
              <span className="status positive">{report.state}</span>
              {active === report.id ? <ChevronUp size={17}/> : <ChevronDown size={17}/>}
            </button>
            {active === report.id && <div className="details stack">
              <ReviewDetails session={session} report={report} secret={secret}
                canRecommend={reviewOpen(program)} onReviewReward={onReviewReward}/>
            </div>}
          </li>)}</ul>}
    </KeyGate>
  </>;
}
