"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { programPath, sandbox, type Program, type Project } from "@shared/program";
import { useProgram, useProject } from "@/lib/use-program";
import { useIdentity } from "./wallet";
import { Empty, Retry } from "./common";

export function intake(program: Program, project: Project) {
  if (program.phase === "Draft") return {
    label: "Awaiting funding", message: "The sponsor must fund the program before reports can open.",
  };
  if (program.phase !== "Open") return {
    label: program.phase, message: "This program no longer accepts reports.",
  };
  if (!program.keyRegistered) return {
    label: "Waiting for triager", message: "The triager must register a report key before you can submit.",
  };
  if (project.address !== sandbox.address && !program.keyApproved) return {
    label: "Waiting for sponsor", message: "The sponsor must approve the triager’s key before you can submit.",
  };
  return null;
}

export function managesProgram(project: Project, account?: string) {
  return !!account && [project.owner, project.triager, project.nominee].some(address => address === account);
}

export function IntakeGate({ children }: { children: ReactNode }) {
  const project = useProject();
  const { account } = useIdentity();
  const program = useProgram();
  if (managesProgram(project, account)) return <Empty title="Use a researcher wallet"
    action={<Link className="btn" href={programPath(project, "workspace")}>Open workspace</Link>}>
    You manage {project.title} with this wallet. Switch wallets to submit a report.
  </Empty>;
  if (!program.data) return program.error ? <Retry retry={program.refetch}/> :
    <p role="status">Checking intake…</p>;
  const blocked = intake(program.data, project);
  if (!blocked) return children;
  if (program.data.phase === "Settled" || program.data.phase === "Intake closed") {
    return <Empty title={blocked.label}
      action={<Link className="btn secondary" href="/programs">Explore bounties</Link>}>
      {project.title} · {blocked.message}
    </Empty>;
  }
  return <Empty title={blocked.label} action={<>
    {program.error && <p role="alert">Unable to refresh the program status.</p>}
    <button type="button" className="btn secondary" disabled={program.isFetching} onClick={() => program.refetch()}>
      {program.isFetching ? "Checking…" : "Check again"}
    </button>
  </>}>{project.title} · {blocked.message}</Empty>;
}
