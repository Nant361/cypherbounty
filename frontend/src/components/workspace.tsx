"use client";
import { useEffect } from "react";
import Link from "next/link";
import { loginForAssignment, logins, rememberRole, roleActions, roleFor, roleNames, rolePath, type Role } from "@/lib/roles";
import { useProject } from "@/lib/use-program";
import { Empty } from "./common";
import { Rotation } from "./escrow-tools";
import { ProgramSwitcher } from "./program-switcher";
import { CustomerDashboard } from "./customer-dashboard";
import { TriagerDashboard } from "./triager-dashboard";
import { Transactions } from "./transactions";
import { AuthGate, SwitchRole, useIdentity, type Session } from "./wallet";

type Dashboard = Exclude<Role, "nominee">;

function AssignedTools({ session, requested, legacy }: { session: Session; requested?: Dashboard; legacy: boolean }) {
  const { account, project, login } = session;
  const role = roleFor(project, account);
  useEffect(() => {
    if (role && loginForAssignment(role) === login && (!requested || role === requested)) rememberRole(account, project, role);
  }, [account, project, role, requested, login]);

  if (!role) return <Empty title="No assignment for this wallet" action={
    <Link className="btn" href="/work">My work</Link>}>
    This wallet has no management role in {project.title}. Choose another program or switch wallets.
  </Empty>;
  if (loginForAssignment(role) !== login) return <Empty title={logins[login].title + " access required"}
    action={<SwitchRole role={loginForAssignment(role)} href={rolePath(project,role)}/>}>
    {role === "nominee" ? "You have a triager invitation for " + project.title + "." :
      "You’re the " + roleNames[role].toLowerCase() + " for " + project.title + " with this wallet."}
  </Empty>;
  if (requested && requested !== role) return <Empty title={roleNames[requested] + " access required"}
    action={<Link className="btn" href={rolePath(project,role)}>
      {roleActions[role]}
    </Link>}>
    {role === "nominee" ? "Accept the invitation before opening the inbox." :
      "You’re the " + roleNames[role].toLowerCase() + " for " + project.title + " with this wallet."}
  </Empty>;
  return <Transactions session={session}>
    {role === "nominee" ? <Rotation nominee/> : role === "customer" ?
      <CustomerDashboard legacy={legacy}/> : <TriagerDashboard legacy={legacy}/>}
  </Transactions>;
}

export function Workspace({ requested }: { requested?: Dashboard }) {
  const project = useProject();
  const { account, signedIn, login } = useIdentity();
  const assigned = signedIn ? roleFor(project, account) : undefined;
  const chosen = login === "customer" ? "customer" : login === "triager" ? "triage" : undefined;
  // A workspace invitation is itself the recovery destination for a nominee.
  const target = requested ?? (assigned === "nominee" && login === "triager" ? undefined : chosen);
  const role = target ?? assigned;
  const dashboard = role === "customer" || role === "triage";
  return <div className={"page stack " + (dashboard ? "dashboard-page" : "narrow")}>
    <div className="between">
      <h1>{dashboard ? roleNames[role] + " dashboard" : "Workspace"}</h1>
      {login === "customer" && role === "customer" &&
        <Link className="btn secondary" href="/programs/new">Create program</Link>}
    </div>
    <ProgramSwitcher page={requested ?? "workspace"}/>
    <AuthGate>{session => <AssignedTools session={session} requested={target} legacy={!requested}/>}</AuthGate>
  </div>;
}
