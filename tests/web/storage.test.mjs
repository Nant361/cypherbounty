import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes, randomUUID } from "node:crypto";
import { isolatedDatabase, rpcFor, testProgram } from "./isolated.mjs";
import { test } from "node:test";
import { createMessage, encrypt, generateKey } from "openpgp";
import { encodeEventTopics, toHex, zeroHash } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { approvalStatement, keyStatement, owner, triager, escrow, sandbox } from "../../apps/web/src/lib/program.ts";
import { policyHash } from "../../apps/web/src/lib/policy.ts";
import { awardConsentTypedData } from "../../packages/chain/src/input.ts";

test("idempotent upload, role isolation, rate limits and concurrent decisions in an isolated database", async t => {
  const db = await isolatedDatabase(t);
  const { approveKey, keysFor, register, reports, submit: upload, updateReport } = await import("../../apps/web/src/server/reports.ts");
  const { getProgram, listPrograms, registerProgram } = await import("../../apps/web/src/server/programs.ts");
  const { indexReceipt } = await import("../../apps/web/src/server/receipts.ts");
  const { rateLimit } = await import("../../apps/web/src/server/request.ts");
  const submit = (account,data) => upload(account,data,testProgram(sandbox),rpcFor(sandbox));
  const key = () => generateKey({ type:"curve25519", userIDs:[{name:"Test"}], format:"object" });
  const [author, reviewer, independent] = await Promise.all([key(),key(),key()]);
  const account = privateKeyToAccount(generatePrivateKey());
  const unrelated = privateKeyToAccount(generatePrivateKey());
  const wallet = account.address;
  const statement = keyStatement(wallet, author.publicKey.getFingerprint());
  const entry = { armor:author.publicKey.armor(), signature:await account.signMessage({message:statement}) };
  await assert.rejects(register(unrelated.address,entry), {status:403});
  assert.equal((await register(wallet,entry)).status,200);
  // A synthetic reviewer fixture avoids requiring the deployed triager wallet to run this test.
  await db.query("INSERT INTO report_keys(vault,wallet,fingerprint,armor,signature) VALUES($1,$2,$3,$4,$5)",
    [escrow.address,triager,reviewer.publicKey.getFingerprint(),reviewer.publicKey.armor(),"fixture"]);
  const id = randomUUID();
  const awardId = "0x" + randomBytes(32).toString("hex");
  const deadline = Math.floor(Date.now()/1000) + 1800;
  const signature = await account.signTypedData(awardConsentTypedData(escrow.address,
    {awardId, recipient:wallet, nonce:1n, deadline:BigInt(deadline)}));
  const sign = async recipient => encrypt({
    message:await createMessage({text:JSON.stringify({id,awardId,account:wallet,vault:escrow.address,
      fields:{title:"Synthetic display test",scope:"Reward workflow",severity:"Low",
        description:"A status label is delayed.",expected:"Show the confirmation."}})}),
    signingKeys:author.privateKey,encryptionKeys:[author.publicKey,recipient],format:"armored",
  });
  const payload = { id, consent:{awardId,deadline,nonce:"1",signature}, ciphertext:await sign(reviewer.publicKey) };
  await assert.rejects(submit(owner,payload),{status:403});
  await assert.rejects(submit(triager,payload),{status:403});
  await assert.rejects(submit(wallet,{...payload,ciphertext:await sign(independent.publicKey)}),{status:400});
  await assert.rejects(submit(wallet,{...payload,consent:{...payload.consent,deadline:1}}),{status:403});
  const saved = await Promise.all([submit(wallet,payload),submit(wallet,payload)]);
  assert.deepEqual(saved.map(res=>res.status).sort(),[200,201]);
  assert.equal((await submit(wallet,payload)).status,200);
  await assert.rejects(submit(wallet,payload),{status:429});
  for (let n=0;n<12;n++) await rateLimit(unrelated.address,"nonce");
  await assert.rejects(rateLimit(unrelated.address,"nonce"),{status:429});
  const list = async (address, view) => (await reports(address,view)).json();
  assert.equal((await list(wallet,"mine")).length,1);
  assert.equal((await list(triager,"inbox")).length,1);
  assert.equal((await list(unrelated.address,"mine")).length,0);
  assert.equal((await list(owner,"funding")).length,0);
  await assert.rejects(list(owner,"inbox"),{status:403});
  const decide = (role,state) => updateReport(role,id,"decision",{state});
  await assert.rejects(decide(owner,"In review"),{status:403});
  await assert.rejects(decide(triager,"Accepted"),{status:409});
  const race = await Promise.allSettled([decide(triager,"In review"),decide(triager,"In review")]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(race.find(r=>r.status==="rejected").reason.status,409);
  await decide(triager,"Accepted");
  await assert.rejects(decide(triager,"Rejected"),{status:409});
  for (const [address,view] of [[owner,"funding"],[wallet,"rewards"]]) {
    const [row] = await list(address,view);
    assert.equal(row.id,id);
    assert.equal(row.state,"Accepted");
    const fields = ["author","awardId","created","id","state"];
    if (view === "rewards") {
      assert.equal(row.consentDeadline,deadline);
      fields.push("consentDeadline");
    }
    assert.deepEqual(Object.keys(row).sort(),fields.sort());
  }
  assert.equal((await list(unrelated.address,"rewards")).length,0);

  await t.test("new vault isolates keys, decisions and payouts, even when the same wallet uses both",async t=>{
    const sponsor = privateKeyToAccount(generatePrivateKey());
    const newVault = privateKeyToAccount(generatePrivateKey()).address;
    const policy = { title:"Second project", description:"Test submissions only.", rules:"Synthetic data only.",
      scope:["Test form"], cap:"5", settlement:86400, triager:unrelated.address };
    const hash = "0x" + randomBytes(32).toString("hex");
    const owner = sponsor.address;
    const create = () => registerProgram(owner,{policy,hash},async () => ({
      ...policy,owner,address:newVault,deployHash:hash,runtimeHash:hash,firstBlock:"42",keyApproved:false,
      policyHash:policyHash(owner,policy),
    }));
    const both = await Promise.all([create(),create()]);
    assert.deepEqual(both.map(r=>r.status).sort(),[200,201]);
    await promisify(execFile)("bash",["scripts/web-db.sh"]);
    const project = await getProgram(newVault.toLowerCase());
    assert.deepEqual(await listPrograms(),[sandbox,project]);
    assert.equal(project.keyApproved,false);
    const second = async (actor,view) => (await reports(actor,view,project)).json();
    assert.deepEqual(await second(wallet,"mine"),[]);
    assert.deepEqual(await second(unrelated.address,"inbox"),[]);
    assert.deepEqual(await second(owner,"funding"),[]);
    assert.deepEqual(await second(wallet,"rewards"),[]);
    await assert.rejects(second(triager,"inbox"),{status:403});
    await assert.rejects(updateReport(unrelated.address,id,"decision",{state:"In review"},project),{status:409});
    await assert.rejects(updateReport(triager,id,"decision",{state:"In review"},project),{status:403});
    assert.deepEqual(await (await keysFor(wallet,project)).json(),{own:null,reviewer:null});
    await assert.rejects(register(wallet,entry,project),{status:403});
    const fingerprint = independent.publicKey.getFingerprint();
    await register(unrelated.address,{armor:independent.publicKey.armor(),signature:await unrelated.signMessage({
      message:keyStatement(unrelated.address,fingerprint,newVault)})},project);
    const approval = { fingerprint,signature:await sponsor.signMessage({message:approvalStatement(project,fingerprint)}) };
    await assert.rejects(approveKey(unrelated.address,approval,project),{status:403});
    await assert.rejects(approveKey(owner,{...approval,signature:await sponsor.signMessage({
      message:approvalStatement(sandbox,fingerprint)})},project),{status:403});
    await approveKey(owner,approval,project);
    assert.equal((await getProgram(newVault)).keyApproved,true);
    assert.equal((await (await keysFor(wallet,project)).json()).reviewer.approval,approval.signature);
    assert.equal((await list(wallet,"mine"))[0].state,"Accepted");
    assert.equal((await (await keysFor(wallet,sandbox)).json()).reviewer.approval,null);
    await t.test("payment links require a successful confirmed claim on the report's own escrow", async () => {
      const blockNumber = 150000000n;
      const blockHash = toHex(123n, {size:32});
      const tx = (vault, n, outcome=1) => {
        const transactionHash = toHex(BigInt(n), {size:32});
        const topics = encodeEventTopics({abi:escrow.abi,eventName:"Finalized",args:{id:3n,operation:3,awardId}});
        const log = { address:vault,transactionHash,blockNumber,blockHash,logIndex:1,topics,
          data:toHex(outcome,{size:32}),removed:false };
        return { transactionHash,blockNumber,blockHash,from:wallet,to:vault,status:"success",logs:[log] };
      };
      const save = (p,receipt,changes={}) => indexReceipt(p,receipt.transactionHash,wallet,{
        receipt:async()=>receipt, rpc:{getBlockNumber:async()=>blockNumber+2n,
          getChainId:async()=>97,getBlock:async()=>({hash:blockHash}),...changes},
      });
      const paid = tx(escrow.address,1);
      const other = tx(newVault,2);
      for (const change of [{to:newVault},{from:owner},{status:"reverted"},{logs:other.logs},
        {logs:[]},{logs:[{...paid.logs[0],removed:true}]},{logs:[{...paid.logs[0],blockHash:zeroHash}]}]) {
        await assert.rejects(save(sandbox,{...paid,...change}),{status:422});
      }
      await assert.rejects(save(sandbox,paid,{getChainId:async()=>56}),{status:422});
      await assert.rejects(save(sandbox,paid,{getBlockNumber:async()=>blockNumber+1n}),{status:409});
      await assert.rejects(save(sandbox,paid,{getBlock:async()=>({hash:zeroHash})}),{status:409});
      await save(project,other);
      await save(sandbox,tx(escrow.address,3,0));
      await save(sandbox,tx(escrow.address,4,2));
      assert.equal((await list(wallet,"rewards"))[0].paymentHash,undefined);
      await Promise.all(Array.from({length:10},()=>save(sandbox,paid)));
      await assert.rejects(save(sandbox,tx(escrow.address,5)),{status:409});
      await assert.rejects(save(sandbox,tx(escrow.address,1,0)),{status:409});
      assert.equal((await list(wallet,"rewards"))[0].paymentHash,paid.transactionHash);
      assert.equal((await list(sandbox.owner,"funding"))[0].paymentHash,paid.transactionHash);
      assert.deepEqual(await second(wallet,"rewards"),[]);
    });
  });
});
