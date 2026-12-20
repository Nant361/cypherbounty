"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { reviewOpen, sandbox, type Report } from "@shared/program";
import { errorLabel } from "@/lib/api";
import { useAwardSummary } from "@/lib/award-summary";
import { useReports } from "@/lib/use-reports";
import { Empty, Retry } from "./common";
import { CopyPublic } from "./copy-public";
import { intake } from "./intake";
import { KeyGate } from "./report-key";
import { inboxGroup, InboxReports, type InboxFilter } from "./reports";
import { RoleLayout } from "./role-layout";
import { useActions } from "./transactions";

const tabs = ["Overview", "Report inbox", "Authorizations", "Review history", "Encryption"] as const;
type Tab = typeof tabs[number];
const authorizationFilters = ["All", "Ready to authorize", "Waiting for consent"] as const;
type AuthorizationFilter = typeof authorizationFilters[number];

export function TriagerDashboard({ legacy }: { legacy: boolean }) {
  const { session, program } = useActions();
  const { project, account } = session;
  const [tab, setTab] = useState<Tab>(legacy ? "Report inbox" : "Overview");
  const [filter, setFilter] = useState<InboxFilter>("All");
  const [authorization, setAuthorization] = useState<AuthorizationFilter>("All");
  const cache = useQueryClient();
  const [checking, setChecking] = useState(false);
  const reports = useReports(session, "inbox");
  const rows = reports.error ? undefined : reports.data;
  const reviewable = reviewOpen(program);
  const awards = useAwardSummary(project.address, account, reviewable ? rows : undefined);
  const pending = !reviewable ? [] : awards.error || !awards.data ? undefined :
    rows?.filter(report => awards.data[report.id] === "Awaiting authorization");
  const validConsent = (report: Report) => !!report.consent && report.consent.deadline > program.timestamp;
  const ready = pending?.filter(validConsent);
  const waiting = pending?.filter(report => !validConsent(report));
  const fresh = rows?.filter(report => report.state === "Submitted");
  const reviewing = rows?.filter(report => report.state === "In review");
  const resolved = rows?.filter(report => inboxGroup(report.state) === "Resolved");
  const blocked = intake(program, project);
  const setup = program.phase === "Draft" || (program.phase === "Open" && !!blocked);
  function select(next: Tab, initial: InboxFilter = "All", scope: AuthorizationFilter = "All") {
    setFilter(initial);
    setAuthorization(scope);
    setTab(next);
  }
  async function refresh() {
    setChecking(true);
    try {
      await Promise.all([reports.refetch(), cache.invalidateQueries({ queryKey: ["program", project.address] }),
        cache.invalidateQueries({ queryKey: ["keys", project.address, account, project.triagerEpoch] }),
        cache.invalidateQueries({ queryKey: ["award-summary", project.address, account] })]);
    } finally { setChecking(false); }
  }
  const reportStatus = reports.error ? <Retry retry={reports.refetch} text={errorLabel(reports.error)}/> :
    !rows ? <p role="status">Loading encrypted reports…</p> : null;
  const authorizationStatus = !reviewable || !rows ? null : awards.error ?
    <Retry retry={awards.refetch} text="Could not verify reward authorizations."/> :
    !pending ? <p role="status">Checking reward authorizations…</p> : null;
  const empty = <Empty title={blocked?.label ?? "No reports yet"}
    action={<button type="button" className="btn secondary" onClick={() => select("Encryption")}>Check report key</button>}>
    {blocked?.message ?? "New reports for " + project.title + " will appear here."}
    {(project.triagerEpoch ?? 1) > 1 && " Earlier reports appear only after their authors share them with you."}
  </Empty>;
  const queue = [
    { label: "New reports", count: fresh?.length, open: () => select("Report inbox", "New") },
    { label: "In review", count: reviewing?.length, open: () => select("Report inbox", "In review") },
    { label: "Ready to authorize", count: ready?.length, open: () => select("Authorizations", "All", "Ready to authorize") },
    { label: "Waiting for consent", count: waiting?.length, open: () => select("Authorizations", "All", "Waiting for consent") },
  ].filter(item => item.count);

  return <RoleLayout label="Triager tools" items={tabs.map(label => ({
    label, active: label === tab, onClick: () => select(label),
    count: label === "Report inbox" && fresh && reviewing ? fresh.length + reviewing.length :
      label === "Authorizations" && rows ? pending?.length : undefined,
  }))}>
    <div className="between">
      <h2>{tab === "Overview" ? "Review queue" : tab === "Report inbox" ? "Triage inbox" : tab}</h2>
      <button type="button" className="link" onClick={refresh} disabled={checking || reports.isFetching}>
        <RefreshCw size={15}/>Refresh
      </button>
    </div>
    {tab === "Overview" && <>
      {setup && <section className="stack-tight">
        <h3>{program.keyRegistered === false ? "Register your report key" : blocked?.label}</h3>
        <p>{program.phase === "Draft" ? "You can register your report key while the customer funds the program." :
          !program.keyRegistered ? "Register your report key so researchers can encrypt reports for you." :
            "Share your key fingerprint with the customer for approval."}</p>
        <div className="row"><button type="button" className="btn" onClick={() => select("Encryption")}>
          {program.keyRegistered ? "View fingerprint" : "Set up encryption"}
        </button></div>
      </section>}
      {program.phase === "Intake closed" && reviewable && <p>The customer must reserve rewards before{" "}
        {new Date(program.refundAfter * 1000).toLocaleString("en-GB", { timeZoneName: "short" })}.</p>}
      {reportStatus}
      {authorizationStatus}
      {queue.length > 0 && <ul className="items" aria-label="Review queue">
        {queue.map(item => <li key={item.label}><button type="button" className="item" onClick={item.open}>
          <span className="grow">{item.label}</span><strong>{item.count}</strong>
        </button></li>)}
      </ul>}
      {rows && !rows.length && !setup && empty}
      {resolved && resolved.length > 0 && <div className="between divided">
        <p>{resolved.length} {resolved.length === 1 ? "report has" : "reports have"} a decision.</p>
        <button className="link" type="button" onClick={() => select("Review history")}>View decisions</button>
      </div>}
    </>}
    {tab !== "Overview" && <KeyGate session={session}>{(secret, reviewer) => {
      if (tab === "Encryption") return <section className="stack-tight">
        {(project.address === sandbox.address || reviewer?.approval) && <>
          <h3>Report key fingerprint</h3>
          <code>{secret.getFingerprint()}</code>
          <div className="row"><CopyPublic fingerprint={secret.getFingerprint()}/></div>
        </>}
        <p>Save an encrypted backup to open reports on another device. Store your passphrase separately.</p>
        <div className="row"><button type="button" className="btn secondary" onClick={() => select("Report inbox")}>
          Open inbox
        </button></div>
      </section>;
      if (!rows) return reportStatus;
      const inbox = <button type="button" className="btn secondary" onClick={() => select("Report inbox")}>Open inbox</button>;
      if (tab === "Authorizations") {
        if (!pending) return authorizationStatus;
        if (!pending.length) return <Empty title="No pending authorizations" action={inbox}>
          {reviewable ? "Accepted reports appear here until you authorize the researcher’s wallet." :
            "The reservation window has ended. You can still review reports."}
        </Empty>;
        const filtered = authorization === "All" ? pending :
          authorization === "Ready to authorize" ? ready : waiting;
        return <>
          <div className="row" role="group" aria-label="Filter authorizations">
            {authorizationFilters.map(scope => <button key={scope} type="button"
              className={scope === authorization ? "btn" : "btn secondary"}
              aria-pressed={scope === authorization} onClick={() => setAuthorization(scope)}>{scope}</button>)}
          </div>
          {filtered?.length ? <InboxReports key={tab} session={session} secret={secret} reports={filtered}
            hint={report => validConsent(report) ? "Ready to authorize" : "Waiting for consent"}/> :
            <p role="status">No reports match this filter.</p>}
        </>;
      }
      if (tab === "Review history") return resolved?.length ? <>
        <p>Open a report to see its review timeline and private notes.</p>
        <InboxReports key={tab} session={session} secret={secret} reports={resolved}/>
      </> : <Empty title="No decisions yet" action={inbox}>
        Start a review in the inbox to accept, reject or mark a report as a duplicate.
      </Empty>;
      return rows.length ? <InboxReports key={tab} session={session} secret={secret} reports={rows}
        initialFilter={filter}/> : empty;
    }}</KeyGate>}
  </RoleLayout>;
}
