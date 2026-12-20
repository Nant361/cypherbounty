"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { programPath, short, type Project } from "@shared/program";
import { useCatalog, useProject, ProjectContext, useProgram } from "@/lib/use-program";
import { rememberProgram } from "@/lib/program-memory";
import { loginForAssignment, roleFor, roleNames } from "@/lib/roles";
import { useIdentity } from "./wallet";
import { Back, Retry } from "./common";

type Selection = { project: Project; publicPage?: boolean; composing?: boolean; children: React.ReactNode };
const titles = { workspace: "Workspace", customer: "Customer dashboard", triage: "Triager dashboard",
  reports: "My reports", rewards: "Rewards", submit: "Submit report" };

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
  const segment = usePathname().split("/").at(-1);
  const route = segment === "sponsor" ? "customer" : segment;
  const page = route === "reports" || route === "rewards" || route === "submit" ||
    route === "customer" || route === "triage" ? route : "workspace";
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
  const { account, login } = useIdentity();
  const router = useRouter();
  const registered = catalog.data ?? [];
  const all = registered.some(p => p.address === current.address) ?
    registered.map(p => p.address === current.address ? current : p) : [current, ...registered];
  const options = all.filter(p => {
    if (p.address === current.address || !account) return true;
    if (page === "workspace") {
      const role = roleFor(p, account);
      return role && loginForAssignment(role) === login;
    }
    if (page === "customer" || page === "triage") return roleFor(p, account) === page;
    return true;
  });
  return <>
    <div className="program-switch">
      <label><span>Program</span>
        <select aria-label="Program" value={current.address} disabled={!catalog.data}
          onChange={event => {
            const next = options.find(p => p.address === event.target.value);
            if (next) router.push(programPath(next, page));
          }}>
          {options.map(p => {
            const role = roleFor(p, account);
            const showRole = role && role !== page;
            return <option key={p.address} value={p.address}>
              {p.title}{showRole ? " · " + roleNames[role] : ""}{options.length > 1 ? " · " + short(p.address) : ""}
            </option>;
          })}
        </select>
      </label>
      <Link href={programPath(current)} className="btn secondary">View program</Link>
    </div>
    {catalog.error && <Retry retry={catalog.refetch} text="Could not load the program list."/>}
  </>;
}
