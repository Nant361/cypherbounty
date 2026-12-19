"use client";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { accepted, programPath, reviewOpen, short, type DashboardGroup, type Program, type Award,
  type DashboardReport, type Project } from "@shared/program";
import { useProgram } from "@/lib/use-program";
import { useAwardSummary } from "@/lib/award-summary";
import { api, errorLabel } from "@/lib/api";
import { AuthGate, type Session } from "./wallet";
import { Empty, Retry } from "./common";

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

function ProgramReports({group,session}:{group:DashboardGroup;session:Session}) {
  const {project,reports} = group;
  const snapshot = useProgram(undefined,project);
  const summary = useAwardSummary(project.address,session.account,reports ?? undefined);
  const program = !snapshot.error ? snapshot.data : undefined;
  const states = !summary.error ? summary.data : undefined;
  const rows = reports?.map(report=>({
    report, next:nextStep(report,program,states?.[report.id]),
    reward:rewardAction(report,project,program,states?.[report.id]),
  }));
  const ready = rows?.filter(row=>row.reward === "Claim reward").length ?? 0;
  return <section className="stack-tight">
    <div className="between">
      <div><h2>{project.title}</h2><small>{short(project.address)}</small></div>
      {reports && <div className="row"><span>{reports.length} {reports.length === 1 ? "report" : "reports"}</span>
        {!!ready && <span className="status positive">{ready} ready to claim</span>}</div>}
    </div>
    {!rows ? <p role="status">Program roles unavailable. Refresh to retry.</p> : <>
      {(snapshot.error || summary.error) ? <p role="status">Reward status unavailable. Refresh to check again.</p> :
        (!program || !states) && <p role="status">Checking rewards…</p>}
      <ul className="items">{rows.map(({report,next,reward})=>{
        const hash = "#report-" + report.id;
        const label = "Report " + report.id.slice(0,8);
        return <li key={report.id} className="between item">
          <div><Link className="link" href={programPath(project,"reports")+hash}>{label}</Link>
            <small>{report.state}</small></div>
          <div className="row">
            {next && <Link className="link" href={programPath(project,"reports")+hash}
              aria-label={next+" for "+label}>{next}</Link>}
            {reward && <Link className={reward==="Claim reward" || reward==="Finalize claim" ? "btn" : "link"}
              href={programPath(project,"rewards")+hash} aria-label={reward+" for "+label}>{reward}</Link>}
          </div>
        </li>;
      })}</ul>
    </>}
  </section>;
}

function Portfolio({session}:{session:Session}) {
  const cache = useQueryClient();
  const dashboard = useQuery({
    queryKey:["dashboard",session.account],queryFn:()=>api<DashboardGroup[]>("dashboard",session.account),
    staleTime:0,gcTime:0,refetchInterval:30_000,
  });
  async function refresh() {
    await Promise.all([dashboard.refetch(),...["award-summary","program"].map(key=>cache.invalidateQueries({queryKey:[key]}))]);
  }
  if (dashboard.error) return <Retry text={errorLabel(dashboard.error)} retry={dashboard.refetch}/>;
  if (!dashboard.data) return <p role="status">Loading your reports…</p>;
  if (!dashboard.data.length) return <Empty title="No reports yet"
    action={<Link className="btn" href="/programs">Browse programs</Link>}>
    Reports and rewards for this wallet will appear here after submission.</Empty>;
  return <>
    <div className="between">
      <p>Reports and rewards for <code>{short(session.account)}</code></p>
      <button className="link" disabled={dashboard.isFetching} onClick={refresh}><RefreshCw size={15}/>Refresh</button>
    </div>
    {dashboard.data.map(group=><ProgramReports key={group.project.address} group={group} session={session}/>)}
  </>;
}

export function Dashboard() {
  return <div className="page narrow stack">
    <h1>Researcher dashboard</h1>
    <AuthGate>{session=><Portfolio key={session.account} session={session}/>}</AuthGate>
  </div>;
}
