"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { programPath, short, type Project } from "@shared/program";
import { useCatalog, useProject, ProjectContext, useProgram } from "@/lib/use-program";
import { rememberProgram } from "@/lib/program-memory";
import { useIdentity } from "./wallet";
import { Back, Retry } from "./common";

type Selection = { project: Project; publicPage?: boolean; composing?: boolean; children: React.ReactNode };
const titles = { workspace: "Workspace", reports: "My reports", rewards: "Rewards", submit: "Submit report" };

function useRememberProgram(project: Project, available: boolean) {
  const { account, isReconnecting } = useIdentity();
  useEffect(() => {
    if (available && !isReconnecting) rememberProgram(account, project.address, project.title);
  }, [account, available, isReconnecting, project.address, project.title]);
}

export function SelectedProgram({ project, publicPage, composing, children }: Selection) {
  useRememberProgram(project,project.version !== 2 || !!publicPage);
  if (project.version === 2) return <CurrentAssignment project={project} publicPage={publicPage} composing={composing}>{children}</CurrentAssignment>;
  return <ProjectContext.Provider key={project.address} value={project}>{children}</ProjectContext.Provider>;
}

function CurrentAssignment({ project, publicPage, composing, children }: Selection) {
  const state = useProgram(undefined,project);
  useRememberProgram(project,!publicPage && !state.error && !!state.data?.project);
  if (publicPage) return <ProjectContext.Provider key={project.address} value={state.data?.project ?? project}>
    {children}
  </ProjectContext.Provider>;
  // A transient read error pauses submission. A new assignment remounts the form
  // so the author must unlock the draft and approve the new recipient.
  if (state.error && !(composing && state.data?.project)) return <ProjectContext.Provider value={project}>
    <AssignmentUnavailable retry={state.refetch}/>
  </ProjectContext.Provider>;
  if (!state.data?.project) return <p className="page narrow" role="status">Confirming program roles…</p>;
  const fresh = state.data.project;
  return <ProjectContext.Provider key={fresh.address + "-" + fresh.triagerEpoch} value={fresh}>
    {children}
  </ProjectContext.Provider>;
}

function AssignmentUnavailable({ retry }: { retry: () => void }) {
  const route = usePathname().split("/").at(-1);
  const page = route === "reports" || route === "rewards" || route === "submit" ? route : "workspace";
  return <div className="page narrow stack">
    <Back href="/programs">All programs</Back>
    <h1>{titles[page]}</h1>
    <ProgramSwitcher page={page}/>
    <Retry retry={retry} text="Could not confirm the current triager. Private access is paused. Retry or choose another program."/>
  </div>;
}

export function ProgramSwitcher({ page }: { page: keyof typeof titles }) {
  const current = useProject();
  const catalog = useCatalog();
  const { account } = useIdentity();
  const router = useRouter();
  const workspace = page === "workspace";
  const registered = catalog.data ?? [];
  const all = registered.some(p => p.address === current.address) ?
    registered.map(p => p.address === current.address ? current : p) : [current, ...registered];
  const role = (p: Project) => p.owner === account ? "Sponsor" : p.triager === account ? "Triager" :
    p.nominee && p.nominee === account ? "Nominee" : null;
  const options = all.filter(p => !workspace || !account || role(p) || p.address === current.address);
  return <>
    <div className="program-switch">
      <label>Program
        <select aria-label="Program" value={current.address} disabled={!catalog.data}
          onChange={event => {
            const next = options.find(p => p.address === event.target.value);
            if (next) router.push(programPath(next, page));
          }}>
          {options.map(p => <option key={p.address} value={p.address}>
            {p.title}{role(p) ? " · " + role(p) : ""} · {short(p.address)}
          </option>)}
        </select>
      </label>
      <Link href={programPath(current)} className="btn secondary">View program</Link>
    </div>
    {catalog.error && <Retry retry={catalog.refetch} text="Could not load the program list."/>}
  </>;
}
