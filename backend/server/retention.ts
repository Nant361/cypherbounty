import { createHash } from "node:crypto";
import { getAddress, isAddress, zeroAddress } from "viem";
import { transaction } from "./db";

// Local administrative command only. No route, background timer or automatic deletion.
type Candidate = { id:string; revision:number; state:string; last_change:string };
export function retentionPlan(vault: string, before: string, approval?: string) {
  if (!isAddress(vault) || getAddress(vault) === zeroAddress || !/^\d{4}-\d{2}-\d{2}$/.test(before) ||
    !Number.isFinite(Date.parse(before)) || new Date(before).toISOString().slice(0,10) !== before ||
    Date.parse(before) > Date.now() || (approval !== undefined && !/^[0-9a-f]{64}$/.test(approval))) {
    throw new Error("Invalid retention parameters");
  }
  const address = getAddress(vault);
  return transaction(async client => {
    if (approval !== undefined) {
      // Prevent concurrent edits, new drafts or payment re-indexing between selection and deletion.
      await client.query("LOCK TABLE reports, report_notes, disclosures, chain_events IN SHARE ROW EXCLUSIVE MODE NOWAIT");
    }
    const result = await client.query<Candidate>(
      `SELECT r.id,r.revision,r.state,greatest(r.updated_at,
         (SELECT max(sent_at) FROM report_notes n WHERE n.report_id=r.id))::text AS last_change
       FROM reports r
       WHERE r.vault=$1 AND NOT r.retention_hold
         AND r.updated_at < $2::timestamptz AND r.deadline < extract(epoch FROM $2::timestamptz)
         AND NOT EXISTS (SELECT 1 FROM report_notes n WHERE n.report_id=r.id AND n.sent_at >= $2::timestamptz)
         AND NOT EXISTS (SELECT 1 FROM disclosures d WHERE d.report_id=r.id)
         AND (r.state IN ('Rejected','Duplicate') OR (r.state='Closed' AND EXISTS
           (SELECT 1 FROM chain_events e WHERE e.vault=r.vault AND e.paid_award=r.award_id)))
       ORDER BY r.id`,[address,before+"T00:00:00Z"]);
    const digest = createHash("sha256").update(JSON.stringify([address,before,result.rows])).digest("hex");
    const counts = { Rejected:0, Duplicate:0, Closed:0 };
    for (const row of result.rows) counts[row.state as keyof typeof counts]++;
    if (approval === undefined) return { counts, removed:0, digest:result.rows.length ? digest : undefined };
    if (!result.rows.length || digest !== approval) throw new Error("Review a fresh retention preview");
    const removed = await client.query("DELETE FROM reports WHERE vault=$1 AND id=ANY($2::uuid[]) RETURNING id",
      [address,result.rows.map(row=>row.id)]);
    if (removed.rowCount !== result.rows.length) throw new Error("Retention count changed");
    return { counts, removed:removed.rowCount };
  });
}
