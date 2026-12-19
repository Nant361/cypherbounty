"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { encodeFunctionData } from "viem";
import type { PrivateKey } from "openpgp";
import { ChevronDown, ChevronUp, LockKeyhole, RefreshCw } from "lucide-react";
import { api, errorLabel } from "@/lib/api";
import { signConsent } from "@/lib/consent";
import { accepted as isAccepted, escrowAt, programApi, programPath, reviewOpen, short, type Report, type Review } from "@shared/program";
import { downloadEvidence } from "@/lib/evidence";
import { useProgram, useProject } from "@/lib/use-program";
import { ProgramSwitcher } from "./program-switcher";
import type { Content } from "@/lib/seal";
import { Retry, Empty } from "./common";
import { KeyGate } from "./report-key";
import { PaymentProgress, RewardTerms } from "./payment-progress";
import { Handoff, ReviewDetails } from "./review";
import { AuthGate, type Session } from "./wallet";
import { useActions, useAward } from "./transactions";

export function useReports(session: Session, view: "inbox" | "funding" | "mine" | "rewards") {
  return useQuery({
    queryKey: ["reports", session.project.address, view, session.account,session.project.triagerEpoch],
    queryFn: () => api<Report[]>(programApi(session.project, "reports?view=" + view), session.account),
    // Reviews and Rewards share a query. Another wallet can accept a report between tab switches.
    staleTime: 0, refetchInterval: 30_000,
  });
}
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

function ReportRow({ report, secret, session, inbox, checkedAt }: {
  report: Report; secret: PrivateKey; session: Session; inbox: boolean; checkedAt: number;
}) {
  const [clear,setClear] = useState<Content>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const cache = useQueryClient();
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
  function decide(state: Review) {
    return act(() => change("decision", { state, revision: report.revision }));
  }
  const reference = "Report " + report.id.slice(0,8);
  const expired = report.consent && report.consent.deadline * 1000 <= checkedAt;
  return <li>
    <button className="item" aria-expanded={!!clear} disabled={busy} onClick={() =>
      clear ? setClear(undefined) : act(async () => {
        const { openReport } = await import("@/lib/seal");
        const detail = report.ciphertext ? report : await api<Report>(programApi(session.project,
          "reports/" + report.id + "?view=" + (inbox ? "inbox" : "mine")), session.account);
        setClear(await openReport(detail, secret, session.project));
      })}>
      <LockKeyhole size={19}/><span className="grow"><strong>{busy ? "Working…" : reference}</strong>
        <small>{new Date(report.created).toLocaleDateString("en-GB")} · {short(report.author)}</small></span>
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
          <button className="btn" disabled={busy} onClick={() => decide("Accepted")}>Accept report</button>
          <button className="btn secondary" disabled={busy} onClick={() => decide("Duplicate")}>Mark duplicate</button>
          <button className="btn secondary" disabled={busy} onClick={() => decide("Rejected")}>Reject</button>
        </div></>}
      {inbox && isAccepted(report.state) && <Authorization report={report}/>}
      {!inbox && isAccepted(report.state) &&
        <Link className="btn secondary" href={programPath(session.project, "rewards")}>Check rewards</Link>}
      {!inbox && expired && !["Rejected","Duplicate"].includes(report.state) &&
        <Renewal report={report} busy={busy} renew={() => act(async () =>
          change("consent", await signConsent(session, report.awardId)))}/>}
      <ReviewDetails session={session} report={report} secret={secret} inbox={inbox}/>
    </div>}
    {error && <p className="feedback" role="alert">{error}</p>}
  </li>;
}

export function ReportList({ session, inbox = false }: { session: Session; inbox?: boolean }) {
  const reports = useReports(session, inbox ? "inbox" : "mine");
  if (reports.error) return <Retry retry={reports.refetch} text={errorLabel(reports.error)}/>;
  if (!reports.data) return <p role="status">Loading encrypted reports…</p>;
  if (!inbox && !reports.data.length) return <Empty title="No reports yet"
    action={<Link className="btn" href={programPath(session.project, "submit")}>Submit report</Link>}>Reports submitted by this wallet will appear here.</Empty>;
  return <KeyGate session={session}>{secret => <>
    <div className="between"><h2>{inbox ? "Triage inbox" : "Encrypted reports"}</h2>
      <button className="link" onClick={() => reports.refetch()} disabled={reports.isFetching}><RefreshCw size={15}/>Refresh</button>
    </div>
    {reports.data.length ? <ul className="items reports">{reports.data.map(report =>
      <ReportRow key={report.id} secret={secret} session={session} report={report}
        inbox={inbox} checkedAt={reports.dataUpdatedAt} />)}</ul> :
      <Empty title="Inbox ready">New reports encrypted for {short(session.project.triager)} will appear here.</Empty>}
  </>}</KeyGate>;
}
export function ReportsPage() {
  return <div className="page narrow stack">
    <h1>My reports</h1>
    <ProgramSwitcher page="reports"/>
    <AuthGate>{session => <ReportList session={session}/>}</AuthGate>
  </div>;
}

export function SponsorReviews({session}: {session: Session}) {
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
            {active === report.id && <div className="details stack"><ReviewDetails session={session} report={report} secret={secret}/></div>}
          </li>)}</ul>}
    </KeyGate>
  </>;
}
