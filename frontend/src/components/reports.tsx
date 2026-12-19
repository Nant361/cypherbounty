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
import { useReports } from "@/lib/use-reports";
import { ProgramSwitcher } from "./program-switcher";
import type { Content } from "@/lib/seal";
import { Dialog, Retry, Empty } from "./common";
import { intake, IntakeGate } from "./intake";
import { KeyGate } from "./report-key";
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
    detail: "You can then authorize a reward. The sponsor decides how much to reserve." },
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

function ReportRow({ report, secret, session, inbox, checkedAt, canRenew }: {
  report: Report; secret: PrivateKey; session: Session; inbox: boolean; checkedAt: number; canRenew: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [pendingRead,setPendingRead] = useState(() =>
    !inbox && typeof window !== "undefined" && window.location.hash === "#report-" + report.id ? report : undefined);
  const focusLinkedReport = useRef(!!pendingRead);
  const [clear,setClear] = useState<Content>();
  const [decision,setDecision] = useState<{ state: keyof typeof decisions; revision?: number }>();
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
    await Promise.all(["reports","case"].map(name => cache.invalidateQueries({queryKey:[name,session.project.address]})));
  }
  function decide(state: Review, revision = report.revision) {
    setDecision(undefined);
    return act(() => change("decision", { state, revision }));
  }
  const reference = "Report " + report.id.slice(0,8);
  const expired = !inbox && !["Rejected","Duplicate"].includes(report.state) &&
    report.consent && report.consent.deadline * 1000 <= checkedAt;
  const confirmation = decision && decisions[decision.state];
  return <li id={"report-" + report.id}>
    <button className="item" ref={trigger} aria-expanded={!!clear} disabled={busy || !!pendingRead} onClick={() => {
      setError("");
      if (clear) setClear(undefined);
      else setPendingRead(report);
    }}>
      <LockKeyhole size={19}/><span className="grow"><strong>{reference}</strong>
        <small>{new Date(report.created).toLocaleDateString("en-GB")} · {short(report.author)}</small>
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
        <p>Accepting a report allows you to authorize the researcher’s wallet. Only the sponsor can reserve funds.</p>
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => setDecision({state:"Accepted",revision:report.revision})}>Accept report</button>
          <button className="btn secondary" disabled={busy} onClick={() => setDecision({state:"Duplicate",revision:report.revision})}>Mark duplicate</button>
          <button className="btn secondary" disabled={busy} onClick={() => setDecision({state:"Rejected",revision:report.revision})}>Reject</button>
        </div>
        {decision && confirmation && <Dialog title={confirmation.title} close={() => setDecision(undefined)}>
          <div className="stack-tight"><small>{project.title} · {reference}</small><strong>{clear.title}</strong></div>
          <p>{confirmation.detail} This decision is final.</p>
          <div className="row">
            <button className="btn secondary" data-initial-focus onClick={() => setDecision(undefined)}>Cancel</button>
            <button className={decision.state === "Accepted" ? "btn" : "btn danger"} disabled={busy}
              onClick={() => decide(decision.state, decision.revision)}>{confirmation.action}</button>
          </div>
        </Dialog>}
      </>}
      {inbox && isAccepted(report.state) && <Authorization report={report}/>}
      {expired &&
        <Renewal report={report} busy={busy} renew={() => act(async () =>
          change("consent", await signConsent(session, report.awardId)))}/>}
      {!inbox && isAccepted(report.state) &&
        <Link className="btn secondary" href={programPath(project, "rewards") + "#report-" + report.id}>Check rewards</Link>}
      <ReviewDetails session={session} report={report} secret={secret} inbox={inbox}/>
    </div>}
    {error && <p className="feedback" role="alert">{error}</p>}
  </li>;
}

export function ReportList({ session, inbox = false }: { session: Session; inbox?: boolean }) {
  const reports = useReports(session, inbox ? "inbox" : "mine");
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
  const blocked = program.data && intake(program.data, project);
  if (!inbox && !reports.data.length) return <IntakeGate><Empty title="No reports yet"
    action={<Link className="btn" href={programPath(project, "submit")}>Submit report</Link>}>
    This wallet has no reports in {project.title}. You can switch programs above.
  </Empty></IntakeGate>;
  return <KeyGate session={session}>{secret => <>
    <div className="between"><h2>{inbox ? "Triage inbox" : "Encrypted reports"}</h2>
      <button className="link" onClick={refresh} disabled={checking || reports.isFetching}><RefreshCw size={15}/>Refresh</button>
    </div>
    {reports.data.length ? <ul className="items reports">{reports.data.map(report =>
      <ReportRow key={report.id} secret={secret} session={session} report={report}
        inbox={inbox} checkedAt={reports.dataUpdatedAt} canRenew={!!program.data && !program.error && reviewOpen(program.data)} />)}</ul> :
      <Empty title={blocked?.label ?? "No reports yet"}>
        {blocked?.message ?? "New reports for " + project.title + " will appear here."}
        {(project.triagerEpoch ?? 1) > 1 && " Earlier reports appear only after their authors share them with you."}
      </Empty>}
  </>}</KeyGate>;
}
export function ReportsPage() {
  return <div className="page narrow stack">
    <h1>My reports</h1>
    <ProgramSwitcher page="reports"/>
    <AuthGate>{session => <ReportList session={session}/>}</AuthGate>
  </div>;
}

export function SponsorReviews({session, onReviewReward}: {session: Session; onReviewReward: (id: string) => void}) {
  const reports = useReports(session,"funding");
  const [active,setActive] = useState<string>();
  return <>
    <div className="stack-tight"><h2>Accepted reports</h2>
      <p>Read recommendations, record fixes and approve redacted summaries. Technical reports stay with researchers and triagers.</p>
    </div>
    <KeyGate session={session}>{secret => reports.error ?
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
              <ReviewDetails session={session} report={report} secret={secret} onReviewReward={onReviewReward}/>
            </div>}
          </li>)}</ul>}
    </KeyGate>
  </>;
}
