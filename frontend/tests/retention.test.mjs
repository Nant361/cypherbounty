import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID,randomBytes } from "node:crypto";
import { isolatedDatabase } from "./isolated.mjs";
import { sandbox } from "../../backend/shared/program.ts";

test("retention requires an identical preview and preserves holds, drafts and unpaid reports",async t=>{
  const db = await isolatedDatabase(t);
  const {retentionPlan} = await import("../../backend/server/retention.ts");
  const vault = sandbox.address, other = sandbox.owner, author = sandbox.owner, triager = sandbox.triager;
  const before = "2024-04-01";
  const word = () => "0x"+randomBytes(32).toString("hex");
  for (const address of [vault,other]) {
    for (const wallet of [author,triager]) {
      await db.query("INSERT INTO report_keys(vault,wallet,fingerprint,armor,signature) VALUES($1,$2,$3,'test','test')",
        [address,wallet,word()]);
    }
  }
  async function create(state,options={}) {
    const id=randomUUID(),award=word();
    await db.query(`INSERT INTO reports(id,vault,author,triager,ciphertext,award_id,consent_nonce,deadline,signature,state,
      created_at,updated_at,retention_hold) VALUES($1,$2,$3,$4,'fixture',$5,$6,$7,'test',$8,'2023-01-01',$9,$10)`,
      [id,options.address??vault,author,triager,award,word(),options.active?4_000_000_000:1,
        state,options.recent?"2024-05-01":"2024-01-01",!!options.hold]);
    if (options.draft) await db.query(`INSERT INTO disclosures(report_id,revision,editor,ciphertext,digest)
      VALUES($1,1,$2,'fixture',$3)`,[id,author,word()]);
    if (options.note) await db.query(`INSERT INTO report_notes(report_id,kind,sender,recipient,epoch,ciphertext,sent_at)
      VALUES($1,'feedback',$2,$3,1,'fixture',$4)`,[id,triager,author,options.note]);
    if (options.paid) await db.query(`INSERT INTO chain_events(vault,tx_hash,log_index,block_number,block_hash,action,outcome,paid_award)
      VALUES($1,$2,0,1234,$3,'Claim','Paid',$4)`,[vault,word(),word(),award]);
    return id;
  }
  const rejected=await create("Rejected",{note:"2024-01-03"});
  await create("Closed",{paid:true});
  await create("Duplicate");
  for (const state of ["Submitted","In review","Accepted","Remediated","Closed"]) await create(state);
  for (const options of [{address:other},{active:true},{recent:true},{hold:true},{note:"2024-05-01"}]) {
    await create("Rejected",options);
  }
  await create("Closed",{paid:true,draft:true});
  assert.throws(()=>retentionPlan(vault,"2024-02-30"));
  assert.throws(()=>retentionPlan(vault,"2999-06-01"));
  assert.throws(()=>retentionPlan("bad",before));
  const preview=await retentionPlan(vault,before);
  assert.deepEqual(preview.counts,{Rejected:1,Duplicate:1,Closed:1});
  assert.equal(preview.removed,0);
  assert.ok(!JSON.stringify(preview).includes(rejected));
  await db.query("UPDATE reports SET retention_hold=true WHERE id=$1",[rejected]);
  await assert.rejects(retentionPlan(vault,before,preview.digest),/fresh retention preview/);
  const fresh=await retentionPlan(vault,before);
  assert.deepEqual(fresh.counts,{Rejected:0,Duplicate:1,Closed:1});
  assert.equal((await retentionPlan(vault,before,fresh.digest)).removed,2);
  assert.equal((await db.query("SELECT count(*) FROM reports")).rows[0].count,"12");
  assert.equal((await db.query("SELECT count(*) FROM disclosures")).rows[0].count,"1");
  assert.equal((await db.query("SELECT count(*) FROM chain_events")).rows[0].count,"2");
  assert.equal((await db.query("SELECT count(*) FROM report_keys")).rows[0].count,"4");
  assert.equal((await retentionPlan(vault,before)).digest,undefined);
  await assert.rejects(retentionPlan(vault,before,fresh.digest));
});
