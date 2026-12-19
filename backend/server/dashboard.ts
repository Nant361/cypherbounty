import type { Address } from "viem";
import type { DashboardGroup, DashboardReport } from "@shared/program";
import { db } from "./db";
import { getProgram } from "./programs";
import { json } from "./request";

type Row = DashboardReport & {vault: Address; triager: Address; epoch: number};

// The dashboard must never fetch ciphertext, consent signatures or report keys.
// Omit pre-acceptance reward references, even from the researcher's own response.
export async function dashboard(wallet: Address) {
  const {rows} = await db.query<Row>(
    `SELECT vault,id,state,triager,review_epoch::int AS epoch,deadline::double precision AS "consentDeadline",
       CASE WHEN state IN ('Accepted','Remediated','Closed') THEN award_id END AS "awardId"
     FROM reports WHERE author=$1 ORDER BY updated_at DESC,id`,[wallet]);
  const groups = new Map<Address,Row[]>();
  for (const row of rows) {
    if (!groups.has(row.vault)) groups.set(row.vault,[]);
    groups.get(row.vault)!.push(row);
  }
  const result: DashboardGroup[] = [];
  const entries = [...groups];
  for (let i=0; i<entries.length; i+=4) {
    result.push(...await Promise.all(entries.slice(i,i+4).map(async ([vault,items])=>{
      // Fail closed per vault while preserving access to other programs.
      const project = await getProgram(vault).catch(()=>null);
      if (!project) return {project:await getProgram(vault,false),reports:null};
      return {project,reports:items.map(({id,state,awardId,triager,epoch,consentDeadline})=>({
        id,state,consentDeadline,awardId:awardId ?? undefined,
        needsHandoff:triager!==project.triager || epoch!==(project.triagerEpoch ?? 1),
      }))};
    })));
  }
  return json(result);
}
