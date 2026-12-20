import { z } from "zod";
import type { Address } from "viem";
import { accepted, type Project, type Review } from "@shared/program";
import { db } from "./db";
import { json, Problem, rateLimit, requireRole, type LoginRole } from "./request";
import { registered, sealedFor } from "./keys";
import { maxEnvelope } from "./envelope";
import { mergeEvidence } from "./proof";

export type Case = {
  id: string; author: Address; state: Review; revision: number; reviewer: boolean;
  proof_url?: string; merge_sha?: string; merged_at?: Date;
};

export async function authorizedCase(wallet: Address, project: Project, id: string): Promise<Case> {
  const found = await db.query<Case>(
    `SELECT id,author,state,revision,proof_url,merge_sha,merged_at,
       (triager=$3 AND triager=$4 AND review_epoch=$5 AND author<>$3) AS reviewer
       FROM reports WHERE vault=$1 AND id=$2`,
    [project.address, z.uuid().parse(id), wallet, project.triager, project.triagerEpoch ?? 1]);
  const row = found.rows[0];
  if (!row || !(row.author === wallet || row.reviewer || (wallet === project.owner && accepted(row.state)))) {
    throw new Problem(404, "Report unavailable.");
  }
  return row;
}

export async function caseContext(wallet: Address, project: Project, id: string, role: LoginRole) {
  const row = await authorizedCase(wallet, project, id);
  // A former author who later became a triager still owns their earlier report.
  requireRole(role, row.author === wallet ? "researcher" : row.reviewer ? "triager" : "customer");
  const partner = row.author === wallet ? project.owner : row.reviewer ? project.owner : row.author;
  const parties = !row.reviewer && accepted(row.state);
  const [events, notes, key, draft] = await Promise.all([
    db.query(`SELECT revision,state,kind,occurred_at AS date FROM report_events
      WHERE report_id=$1 ORDER BY revision`, [id]),
    db.query(`SELECT n.kind,n.sender,n.recipient,n.ciphertext,n.epoch::integer AS version,
      json_build_object('wallet',k.wallet,'fingerprint',k.fingerprint,'armor',k.armor,'signature',k.signature) AS "senderKey"
      FROM report_notes n JOIN report_keys k ON k.vault=$3 AND k.wallet=n.sender
      WHERE n.report_id=$1 AND (n.recipient=$2 OR (n.sender=$2 AND n.epoch=$4)) ORDER BY n.sent_at`,
      [id, wallet, project.address, project.triagerEpoch ?? 1]),
    (parties || row.reviewer) ? registered(project.address, partner) : null,
    parties ? db.query(`SELECT d.revision AS version,d.digest,d.editor AS sender,d.ciphertext,
      d.author_signature IS NOT NULL AS "authorApproved", d.sponsor_signature IS NOT NULL AS "sponsorApproved",
      d.published_text AS published,
      json_build_object('wallet',k.wallet,'fingerprint',k.fingerprint,'armor',k.armor,'signature',k.signature) AS "senderKey"
      FROM disclosures d JOIN report_keys k ON k.vault=$2 AND k.wallet=d.editor WHERE d.report_id=$1`,
      [id,project.address]) : null,
  ]);
  const current = draft?.rows[0];
  return json({ events: events.rows, notes: notes.rows, partner: key ?? undefined,
    proof: row.proof_url ? { url: row.proof_url, sha: row.merge_sha, merged: row.merged_at } : undefined,
    disclosure: current ? { ...current, kind: "disclosure",
      recipient: current.sender === project.owner ? row.author : project.owner } : undefined });
}

const revision = z.number().int().positive();
const shortCipher = z.string().max(65536).startsWith("-----BEGIN PGP MESSAGE-----");

export async function addNote(wallet: Address, project: Project, id: string, data: unknown) {
  const row = await authorizedCase(wallet,project,id);
  if (!row.reviewer) throw new Problem(403, "Only the assigned triager can send a review note.");
  const input = z.strictObject({ kind: z.enum(["feedback","recommendation"]), ciphertext: shortCipher }).parse(data);
  const recommendation = input.kind === "recommendation";
  if (row.state === "Submitted" || (recommendation && row.state !== "Accepted")) {
    throw new Problem(409, "Start a review first. Recommendations require acceptance.");
  }
  await rateLimit(wallet,"note");
  const recipient = recommendation ? project.owner : row.author;
  const ciphertext = await sealedFor(input.ciphertext, project, wallet, recipient);
  const result = await db.query(
    `INSERT INTO report_notes(report_id,kind,sender,recipient,epoch,ciphertext)
     SELECT id,$2,$3,$4,review_epoch,$5 FROM reports WHERE id=$1 AND vault=$6 AND revision=$7 AND triager=$3
       AND review_epoch=$8 AND ($9 OR EXISTS(SELECT 1 FROM programs WHERE vault=$6 AND active_triager=$3 AND triager_epoch=$8))
     ON CONFLICT DO NOTHING`,
    [id,input.kind,wallet,recipient,ciphertext,project.address,row.revision,project.triagerEpoch ?? 1,project.version !== 2]);
  if (!result.rowCount) throw new Problem(409, "A note already exists or the review changed.");
  return json({ id },201);
}

export async function handoff(wallet: Address, project: Project, id: string, data: unknown) {
  const row = await authorizedCase(wallet, project, id);
  if (row.author !== wallet || project.version !== 2 || wallet === project.triager) {
    throw new Problem(403, "Only the researcher can share a report with a replacement triager.");
  }
  const input = z.strictObject({ revision, ciphertext: z.string().max(maxEnvelope) }).parse(data);
  await rateLimit(wallet, "handoff");
  const sealed = await sealedFor(input.ciphertext, project, wallet, project.triager, true);
  const result = await db.query(
    `WITH changed AS (UPDATE reports SET triager=$4,review_epoch=$5,ciphertext=$6,revision=revision+1,updated_at=now()
       WHERE id=$1 AND vault=$2 AND author=$3 AND review_epoch<$5 AND revision=$7
       AND EXISTS(SELECT 1 FROM programs WHERE vault=$2 AND active_triager=$4 AND triager_epoch=$5
          AND approved_fingerprint IS NOT NULL) RETURNING id,revision,state,author)
     INSERT INTO report_events(report_id,revision,state,actor,kind) SELECT id,revision,state,author,'handoff' FROM changed`,
    [id,project.address,wallet,project.triager,project.triagerEpoch,sealed,input.revision]);
  if (!result.rowCount) throw new Problem(409, "The assignment has changed. Reload the report.");
  return json({ id });
}

export async function resolveCase(wallet: Address, project: Project, id: string, action: "remediate" | "close",
  data: unknown, check = mergeEvidence) {
  const row = await authorizedCase(wallet,project,id);
  const fixing = action === "remediate";
  if (wallet !== (fixing ? project.owner : row.author)) throw new Problem(403, "This wallet cannot change this status.");
  if (row.state !== (fixing ? "Accepted" : "Remediated")) throw new Problem(409, "The report status has changed.");
  const input = z.strictObject({ revision, url: z.string().max(256).optional() }).parse(data);
  if (!fixing && input.url !== undefined) throw new Problem(400, "Only the customer can provide a merge link.");
  if (input.url) await rateLimit(wallet, "proof");
  const proof = input.url ? await check(input.url) : null;
  const state = fixing ? "Remediated" : "Closed";
  const result = await db.query(
    `WITH changed AS (UPDATE reports SET state=$5,revision=revision+1,updated_at=now(),
       proof_url=coalesce($6,proof_url),merge_sha=coalesce($7,merge_sha),merged_at=coalesce($8,merged_at)
       WHERE vault=$1 AND id=$2 AND revision=$3 AND state=$4 RETURNING id,revision,state)
     INSERT INTO report_events(report_id,revision,state,actor,kind) SELECT id,revision,state,$9,'state' FROM changed`,
    [project.address,id,input.revision,row.state,state,proof?.url,proof?.sha,proof?.merged,wallet]);
  if (!result.rowCount) throw new Problem(409, "The report changed. Refresh the status.");
  return json({ id, state });
}
