// Optional, read-only BSC Testnet integration test. No demo keys, shared database or running app required.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isolatedDatabase } from "./isolated.mjs";
import lab from "../../backend/packages/chain/deployments/bsc-lab.json" with { type: "json" };
import relay from "../../backend/packages/chain/deployments/bsc-release.json" with { type: "json" };
import sandbox from "../../backend/packages/chain/deployments/bsc-testnet.json" with { type: "json" };

test("empty local registry can replay the public programs and receipts twice without private data",async t=>{
  const db = await isolatedDatabase(t);
  const steps = ["web:db","web:seed:lab","web:seed:release","web:index"];
  for (let run=1;run<=2;run++) {
    for (const task of steps) {
      t.diagnostic("Pass "+run+" "+task);
      await promisify(execFile)("npm",["run",task],{timeout:240000});
    }
    const count = async table => Number((await db.query("SELECT count(*) FROM "+table)).rows[0].count);
    for (const table of ["sessions","challenges","reports","report_keys","triager_approvals",
      "report_notes","report_events","disclosures"]) assert.equal(await count(table),0,table);
    assert.equal(await count("programs"),2); // The original sandbox comes from its build manifest.
    assert.equal(await count("index_checkpoints"),3);
    const {rows} = await db.query(`SELECT vault, count(*)::int AS entries, count(paid_award)::int AS payments
      FROM chain_events GROUP BY vault`);
    assert.deepEqual(Object.fromEntries(rows.map(r=>[r.vault,[r.entries,r.payments]])),{
      [sandbox.vault]:[8,2],[lab.vault]:[4,1],[relay.vault]:[10,1],
    });
    assert.equal(await count("program_receipts"),22);
    const checked = await db.query(`SELECT 1 FROM program_receipts p JOIN chain_events e USING(vault,tx_hash,block_number,block_hash)
      WHERE p.paid_award IS NOT DISTINCT FROM e.paid_award`);
    assert.equal(checked.rowCount,22);
    const current = await db.query("SELECT active_triager,triager_epoch,approved_fingerprint FROM programs WHERE vault=$1",[relay.vault]);
    assert.deepEqual(current.rows[0],{active_triager:relay.replacement,triager_epoch:"2",approved_fingerprint:null});
  }
});
