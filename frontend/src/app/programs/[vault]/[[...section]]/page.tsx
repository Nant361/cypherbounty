import { notFound } from "next/navigation";
import { getProgram } from "@server/programs";
import { Problem } from "@server/request";
import { publicSnapshot } from "@server/chain";
import { SelectedProgram } from "@/components/program-switcher";
import { ProgramDetail } from "@/components/program";
import { Workspace } from "@/components/workspace";
import { ReportsPage } from "@/components/reports";
import { RewardsPage } from "@/components/rewards";
import { SubmitPage } from "@/components/submit";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ vault: string; section?: string[] }> };

async function resolve(vault: string) {
  // Pages may render public policy during an RPC outage. Private APIs always recheck roles.
  try { return await getProgram(vault, false); }
  catch (error) {
    if (error instanceof Problem && error.status === 404) notFound();
    throw error;
  }
}

export async function generateMetadata({ params }: Props) {
  const { vault, section } = await params;
  const project = await resolve(vault);
  const names: Record<string, string> = { workspace: "Workspace", submit: "Submit report",
    customer: "Customer dashboard", sponsor: "Customer dashboard", triage: "Triager dashboard",
    reports: "My reports", rewards: "Rewards" };
  return { title: section ? names[section[0]] + " · " + project.title : project.title };
}

export default async function ScopedPage({ params }: Props) {
  const { vault, section } = await params;
  const segment = section?.join("/");
  const page = segment === "sponsor" ? "customer" : segment;
  if (page && !["workspace", "customer", "triage", "reports", "rewards", "submit"].includes(page)) notFound();
  const project = await resolve(vault);
  // V2 gets its latest assignment and snapshot together from the program endpoint.
  const initial = page || project.version === 2 ? undefined : await publicSnapshot(project).catch(() => undefined);
  return <SelectedProgram project={project} publicPage={!page} composing={page === "submit"}>
    {page === "customer" || page === "triage" ? <Workspace requested={page}/> :
      page === "workspace" ? <Workspace/> : page === "reports" ? <ReportsPage/> :
      page === "rewards" ? <RewardsPage/> : page === "submit" ? <SubmitPage/> :
      <ProgramDetail initial={initial}/>}
  </SelectedProgram>;
}
