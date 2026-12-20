"use client";
import Link from "next/link";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { accepted, programPath, reviewOpen, short, type DashboardGroup, type Program, type Award,
  type DashboardReport, type Project, type Review } from "@shared/program";
import { useCatalog, useProgram } from "@/lib/use-program";
import { useAwardSummary } from "@/lib/award-summary";
import { api, errorLabel } from "@/lib/api";
import { AuthGate, type Session } from "./wallet";
import { Empty, Retry } from "./common";
import { RoleLayout } from "./role-layout";
import { ResearchDrafts, useResearchDrafts } from "./research-drafts";
import styles from "./research-home.module.css";

const sections = ["Overview","My reports","Drafts","Rewards","Private reputation","Settings"] as const;
type Section = typeof sections[number];
const statuses: Review[] = ["Submitted","In review","Accepted","Remediated","Closed","Rejected","Duplicate"];
const browse = <Link className="btn" href="/programs">Browse programs</Link>;

function nextStep(report:DashboardReport, program?:Program, state?:Award["state"]) {
  if (!program) return;
  if (report.needsHandoff && !["Rejected","Duplicate","Closed"].includes(report.state)) return "Review new triager";
  if (report.state === "Remediated") return "Verify fix";
  if (reviewOpen(program) && !["Rejected","Duplicate"].includes(report.state) &&
    (!accepted(report.state) || state === "Awaiting authorization") && report.consentDeadline <= program.timestamp)
    return "Renew consent";
}

function rewardAction(report:DashboardReport, project:Project, program?:Program, state?:Award["state"]) {
  if (!accepted(report.state)) return;
  if (!program || !state) return "Check reward";
  if (state === "Paying" && program.pending?.award === report.awardId) return "Finalize claim";
  if (!program.pending && (state === "Reserved" || (state === "Reconcile" && project.version === 2))) return "Claim reward";
  if (["Eligible","Awaiting authorization","Needs revision"].includes(state) && !reviewOpen(program)) return "Window ended";
  return state;
}

function ProgramReports({group,session,view,status}:{
  group:DashboardGroup;session:Session;view:Section;status:string;
}) {
  const {project,reports} = group;
  const snapshot = useProgram(undefined,project);
  const summary = useAwardSummary(project.address,session.account,reports ?? undefined);
  const program = !snapshot.error ? snapshot.data : undefined;
  const states = !summary.error ? summary.data : undefined;
  const rows = reports?.map(report=>{
    const next = nextStep(report,program,states?.[report.id]);
    const reward = rewardAction(report,project,program,states?.[report.id]);
    const claim = reward === "Claim reward" || reward === "Finalize claim";
    return {report,next,reward,claim,action:!!next || claim};
  }).filter(({action},index)=>view === "Overview" ? action || index === 0 : status !== "Needs action" || action);
  const ready = rows?.filter(row=>row.reward === "Claim reward").length ?? 0;
  const unavailable = snapshot.error || summary.error;
  const checking = !program || !states;
  if (rows && !rows.length && !unavailable && !checking) return null;
  if (view === "Overview") rows?.sort((a,b)=>Number(b.action)-Number(a.action));
  return <section className="stack-tight">
    <div className="between">
      <h3><Link className={styles.program} href={programPath(project)}>
        {project.title}<small>{short(project.address)}</small>
      </Link></h3>
      {reports && view === "Overview" && <div className="row"><span>{reports.length} {reports.length === 1 ? "report" : "reports"}</span>
        {!!ready && <span className="status positive">{ready} ready to claim</span>}</div>}
    </div>
    {!rows ? <p role="status">Program roles unavailable. Refresh to retry.</p> : <>
      {unavailable ? <p role="status">Reward status unavailable. Refresh to check again.</p> :
        checking && <p role="status">Checking rewards…</p>}
      {!!rows.length && <ul className="items">{rows.map(({report,next,reward,claim})=>{
        const hash = "#report-" + report.id;
        const label = "Report " + report.id.slice(0,8);
        return <li key={report.id} className="between item">
          <div><Link className="link" href={programPath(project,"reports")+hash}>{label}</Link>
            <small>{report.state}</small></div>
          {(next || reward) && <div className="row">
            {next && <Link className="link" href={programPath(project,"reports")+hash}
              aria-label={next+" for "+label}>{next}</Link>}
            {reward && <Link className={claim ? "btn" : "link"}
              href={programPath(project,"rewards")+hash} aria-label={reward+" for "+label}>{reward}</Link>}
          </div>}
        </li>;
      })}</ul>}
    </>}
  </section>;
}

function ProgramLinks({projects,action,href}:{
  projects:Project[];action:string;href:(project:Project)=>string;
}) {
  return <ul className="items">{projects.map(project=>
    <li className="item between" key={project.address}>
      <div><strong>{project.title}</strong><small>{short(project.address)}</small></div>
      <Link className="btn secondary" aria-label={action+" for "+project.title}
        href={href(project)}>{action}</Link>
    </li>)}</ul>;
}

function ReportViews({groups,session,view,showAll,status,setStatus}:{
  groups:DashboardGroup[];session:Session;view:Section;showAll:()=>void;status:string;setStatus:(status:string)=>void;
}) {
  const filter = view === "My reports" ? status : "All statuses";
  const filtered = groups.flatMap<DashboardGroup>(group=>{
    if (!group.reports) return [group];
    let reports = group.reports;
    if (view === "Rewards") reports = reports.filter(r=>accepted(r.state));
    if (filter !== "All statuses" && filter !== "Needs action") reports = reports.filter(r=>r.state === filter);
    return reports.length ? [{...group,reports}] : [];
  });
  if (view === "Rewards" && !filtered.length) return <Empty title="No eligible reports"
    action={<button className="btn secondary" onClick={showAll}>View my reports</button>}>
    Accepted reports appear here after review.</Empty>;
  return <>
    {view === "Overview" && <div className="between">
      <p>Latest reports and follow-ups</p>
      {groups.some(group=>(group.reports?.length ?? 0) > 1) &&
        <button className="link" onClick={showAll}>View all reports</button>}
    </div>}
    {view === "My reports" && <div className="between">
      <label>Report status<select value={status} onChange={event=>setStatus(event.target.value)}>
        {["All statuses","Needs action",...statuses].map(value=><option key={value}>{value}</option>)}
      </select></label>
      {status !== "All statuses" && <button className="link" onClick={showAll}>Show all reports</button>}
    </div>}
    <div className="stack">
      {filtered.map(group=><ProgramReports key={group.project.address} group={group} session={session}
        view={view} status={filter}/>)}
      <p className={styles.emptyResult} role="status">{filter === "Needs action" ?
        "No reports need your attention." : "No reports match this status."}</p>
    </div>
  </>;
}

function Portfolio({session}:{session:Session}) {
  const cache = useQueryClient();
  const [view,setView] = useState<Section>("Overview");
  const [status,setStatus] = useState("All statuses");
  const dashboard = useQuery({
    queryKey:["dashboard",session.account],queryFn:()=>api<DashboardGroup[]>("dashboard",session.account),
    staleTime:0,gcTime:0,refetchInterval:30_000,
  });
  const catalog = useCatalog();
  const groups = dashboard.error ? [] : dashboard.data ?? [];
  const projects = groups.map(group=>group.project);
  const drafts = useResearchDrafts(session,[...projects,...(catalog.data ?? [])]);
  const saved = drafts.error ? [] : drafts.data ?? [];
  const complete = !dashboard.error && dashboard.data && groups.every(group=>group.reports !== null);
  const reports = groups.flatMap(group=>group.reports ?? []);
  const counts:Partial<Record<Section,number>> = {
    "My reports":complete ? reports.length : undefined,
    Rewards:complete ? reports.filter(report=>accepted(report.state)).length : undefined,
    Drafts:!catalog.error && catalog.data && !drafts.error ? drafts.data?.length : undefined,
  };
  const local = view === "Drafts" || view === "Settings";
  const draftsReady = counts.Drafts !== undefined;
  async function refresh() {
    await Promise.all([dashboard.refetch(),catalog.refetch(),drafts.refetch(),
      ...["award-summary","program"].map(key=>cache.invalidateQueries({queryKey:[key]}))]);
  }
  function showAll() {
    setStatus("All statuses");
    setView("My reports");
  }
  function content() {
    if (view === "Drafts") return <ResearchDrafts drafts={saved} ready={draftsReady}/>;
    if (view === "Settings") {
      const programs = [...new Map([...saved.map(d=>d.project),...projects].map(p=>[p.address,p])).values()];
      return <>
        <p>Unlock your report key in each program to save a backup. To restore a key, use your encrypted .asc file and passphrase.</p>
        {!!programs.length && <ProgramLinks projects={programs} action="Report key"
          href={p=>programPath(p,projects.some(project=>project.address === p.address) ? "reports" : "submit")}/>}
        {!programs.length && complete && draftsReady && <Empty title="No reports or drafts" action={browse}>
          Choose a program to create a report key with your first submission.</Empty>}
      </>;
    }
    if (!dashboard.data || dashboard.error) return null;
    if (!groups.length) return <Empty title="No reports yet" action={browse}>
      Reports and rewards for this wallet will appear here after submission.</Empty>;
    if (view === "Private reputation") {
      const current = projects.filter(project=>project.version === 2);
      return current.length ? <>
        <p>Each program counts only the paid rewards you choose to include. Your participation is public. Open a program to reveal your private earnings.</p>
        <ProgramLinks projects={current} action="View private earnings" href={p=>programPath(p,"rewards")+"#reputation"}/>
      </> : <Empty title="No V2 programs yet" action={browse}>
        Private reputation is available for reports in V2 programs.</Empty>;
    }
    return <ReportViews groups={groups} session={session} view={view} showAll={showAll}
      status={status} setStatus={setStatus}/>;
  }
  return <RoleLayout label="Researcher tools" items={[
    ...sections.map(label=>({label,active:view === label,onClick:()=>setView(label),count:counts[label]})),
    {label:"Explore bounties",href:"/programs"},
  ]}>
    <div className="between">
      <div><h2>{view}</h2><small>Wallet <code>{short(session.account)}</code></small></div>
      <button className="link" disabled={dashboard.isFetching} onClick={refresh}><RefreshCw size={15} aria-hidden/>Refresh</button>
    </div>
    {view !== "Drafts" && (dashboard.error ? <Retry text={errorLabel(dashboard.error)} retry={dashboard.refetch}/> :
      !dashboard.data && <p role="status">Loading your reports…</p>)}
    {local && (catalog.error ? <Retry retry={catalog.refetch} text="Could not load the full program list."/> :
      (catalog.isPending || drafts.isPending) && <p role="status">Checking this browser for drafts…</p>)}
    {local && drafts.error && <Retry retry={drafts.refetch} text="Enable local storage to check this browser for drafts."/>}
    {content()}
  </RoleLayout>;
}

export function Dashboard() {
  return <div className="page stack dashboard-page">
    <h1>Researcher dashboard</h1>
    <AuthGate>{session=><Portfolio key={session.account} session={session}/>}</AuthGate>
  </div>;
}
