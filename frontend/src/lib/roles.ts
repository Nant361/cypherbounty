import type { Address } from "viem";
import { programPath, type Project } from "@shared/program";

export const logins = {
  researcher: { title: "Researcher", description: "Submit private reports and claim rewards." },
  customer: { title: "Customer", description: "Create programs, fund escrow and allocate rewards." },
  triager: { title: "Triager", description: "Review assigned reports and authorize rewards." },
} as const;
export type Login = keyof typeof logins;
export function loginForPath(pathname: string): Login | undefined {
  const section = pathname.split("/").at(-1);
  if (pathname === "/programs/new" || section === "customer" || section === "sponsor") return "customer";
  if (section === "triage" || section === "triager") return "triager";
  if (["researcher","dashboard","submit","reports","rewards"].includes(section ?? "")) return "researcher";
}

// Keep the local workflow only when the chosen role can use this page.
export function continueHere(pathname: string, login: Login) {
  if (pathname.endsWith("/workspace")) return login !== "researcher";
  return loginForPath(pathname) === login;
}

export type LoginChoice = { path: string; role: Login };
const resumeKey = "cb-login-role:97";
export function returningLogin(): LoginChoice | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(resumeKey) ?? "null");
    if (typeof value?.path === "string" && Object.hasOwn(logins,value.role)) return value;
  } catch { /* A new tab or blocked storage always starts at role selection. */ }
}

export function rememberLogin(choice?: LoginChoice) {
  try {
    if (choice) sessionStorage.setItem(resumeKey,JSON.stringify(choice));
    else sessionStorage.removeItem(resumeKey);
  } catch { /* The connected wallet still works in memory. */ }
}

export const roleNames = { customer: logins.customer.title, triage: logins.triager.title, nominee: "Triager invitation" } as const;
export type Role = keyof typeof roleNames;
export const roleActions = {
  customer: "Open customer dashboard", triage: "Open triager dashboard", nominee: "Review invitation",
} as const;
export type Assignment = { role: Role; project: Project };

export function roleFor(project: Project, account?: Address): Role | undefined {
  if (!account) return;
  if (project.owner === account) return "customer";
  if (project.triager === account) return "triage";
  if (project.nominee === account) return "nominee";
}

export function rolePath(project: Project, role: Role) {
  return programPath(project, role === "nominee" ? "workspace" : role);
}

const recentKey = (account: Address, role: Role) => "cb-role:97:" + account + ":" + role;

export function rememberRole(account: Address, project: Project, role: Role) {
  if (roleFor(project, account) !== role) return;
  try { sessionStorage.setItem(recentKey(account, role), project.address); } catch {}
}

// Recent selections only change the order of programs already in the catalog.
export function workItems(projects: Project[], account: Address): Assignment[] {
  const result: Assignment[] = [];
  for (const role of ["customer", "triage", "nominee"] as const) {
    let recent: string | null = null;
    try { recent = sessionStorage.getItem(recentKey(account, role)); } catch {}
    const matches = projects.filter(project => roleFor(project, account) === role);
    matches.sort((a,b) => Number(b.address === recent) - Number(a.address === recent));
    for (const project of matches) result.push({ role, project });
  }
  return result;
}

export function forLogin(items: Assignment[], login?: Login) {
  if (!login) return items;
  if (login === "researcher") return [];
  return items.filter(({role}) => login === "customer" ? role === "customer" : role === "triage" || role === "nominee");
}

export function workDestination(items: Assignment[], login?: Login) {
  if (login === "researcher" || (!login && !items.length)) return "/dashboard";
  const matches = forLogin(items, login);
  if (matches.length === 1) return rolePath(matches[0].project, matches[0].role);
}
