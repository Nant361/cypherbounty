import type { NextRequest } from "next/server";
import { authenticate } from "./auth";
import { dashboard } from "./dashboard";
import { publicSnapshot } from "./chain";
import { checkDemo } from "./demo";
import { indexedActivity } from "./indexer";
import { approveKey, keysFor, register, reports, submit, updateReport } from "./reports";
import { getProgram, listPrograms, registerProgram } from "./programs";
import { recordReceipt } from "./receipts";
import { addNote, caseContext, handoff, resolveCase } from "./lifecycle";
import { disclosures, editDisclosure } from "./disclosures";
import { sandbox } from "@shared/program";
import { fail, json, originFor, Problem, readBody, session } from "./request";

type Context = { params: Promise<{ path: string[] }> };

async function scope(parts: string[], publicRead = false) {
  if (parts[0] !== "programs") return { project: sandbox, parts };
  if (!parts[1]) throw new Problem(404, "Missing program address.");
  // Published summaries and confirmed events need no live role lookup. Keep all
  // other endpoints, including every write, behind the current assignment check.
  const history = publicRead && parts.length === 3 && ["activity","disclosures"].includes(parts[2]);
  return { project: await getProgram(parts[1], !history), parts: parts.slice(2) };
}

export async function GET(req: NextRequest, context: Context) {
  try {
    const { path } = await context.params;
    if (path.length === 2 && path[0] === "demo" && path[1] === "receipts") {
      try { return json(await checkDemo()); }
      catch { throw new Problem(503, "Could not check receipts on BSC Testnet."); }
    }
    if (path.length === 1 && path[0] === "programs") return json(await listPrograms());
    const { project, parts } = await scope(path, true);
    const route = parts.join("/");
    if (!parts.length) return json({ ...await publicSnapshot(project), project });
    if (route === "program") return json(await publicSnapshot(project));
    if (route === "disclosures") return await disclosures(project);
    if (route === "activity") {
      const page = req.nextUrl.searchParams.get("page") ?? "0";
      if (!/^(0|[1-9][0-9]{0,5})$/.test(page)) throw new Problem(400,"Invalid page.");
      try {
        const { entries, partial, more } = await indexedActivity(project,Number(page));
        const response = json(entries);
        if (partial) response.headers.set("X-CB-Activity-Partial", "1");
        if (more) response.headers.set("X-CB-Activity-More","1");
        return response;
      } catch {
        throw new Problem(503, "Could not load activity from BSC Testnet.");
      }
    }
    const origin = originFor(req);
    if (path[0] === "auth" && route === "auth/session") {
      try { return json({ wallet: await session(req, origin) }); }
      catch (error) {
        if (error instanceof Problem && error.status === 401) return json({ wallet: null });
        throw error;
      }
    }
    const wallet = await session(req, origin);
    if (path.length === 1 && route === "dashboard") return await dashboard(wallet);
    if (route === "keys") return await keysFor(wallet, project);
    if (route === "reports") return await reports(wallet, req.nextUrl.searchParams.get("view"), project);
    if (parts[0] === "reports" && parts.length === 2) {
      return await reports(wallet, req.nextUrl.searchParams.get("view") === "inbox" ? "inbox" : "mine", project, parts[1]);
    }
    if (parts[0] === "reports" && parts.length === 3 && parts[2] === "context") {
      return await caseContext(wallet, project, parts[1]);
    }
    throw new Problem(404, "Unknown resource.");
  } catch (error) {
    return fail(error);
  }
}

export async function POST(req: NextRequest, context: Context) {
  try {
    const origin = originFor(req);
    const { path } = await context.params;
    if (path[0] === "auth") return await authenticate(req, origin, path.join("/"), await readBody(req));
    const wallet = await session(req, origin);
    const large = req.headers.get("x-cb-envelope") === "large" &&
      /^(?:programs\/0x[a-fA-F0-9]{40}\/)?reports(?:\/[0-9a-f-]{36}\/handoff)?$/.test(path.join("/"));
    const body = await readBody(req, large ? 4_400_000 : 75_000);
    if (path.length === 1 && path[0] === "programs") return await registerProgram(wallet, body);
    const { project, parts } = await scope(path);
    const route = parts.join("/");
    if (route === "receipts") return await recordReceipt(wallet, body, project);
    if (route === "keys") return await register(wallet, body, project);
    if (route === "keys/approve") return await approveKey(wallet, body, project);
    if (route === "reports") return await submit(wallet, body, project);
    if (parts.length === 3 && parts[0] === "reports") {
      if (parts[2] === "handoff") return await handoff(wallet, project, parts[1], body);
      if (parts[2] === "note") return await addNote(wallet, project, parts[1], body);
      if (parts[2] === "disclosure") return await editDisclosure(wallet, project, parts[1], body);
      if (parts[2] === "remediate" || parts[2] === "close") {
        return await resolveCase(wallet, project, parts[1], parts[2], body);
      }
      return await updateReport(wallet, parts[1], parts[2], body, project);
    }
    throw new Problem(404, "Unknown action.");
  } catch (error) {
    return fail(error);
  }
}
