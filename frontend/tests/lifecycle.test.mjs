import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { generateKey } from "openpgp";
import { zeroAddress, zeroHash } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { isolatedDatabase, rpcFor, testProgram } from "./isolated.mjs";
import { restoredCopy } from "./recovery.mjs";
import { policyHash } from "../../backend/shared/policy.ts";
import { approvalStatement, keyStatement } from "../../backend/shared/program.ts";
import { disclosureDigest, publicationStatement } from "../../backend/shared/correspondence.ts";
import { sealReport, openReport, sealMessage, openMessage } from "../src/lib/seal.ts";
import { readEvidence } from "../src/lib/evidence.ts";
import { awardConsentTypedData } from "../../backend/packages/chain/src/input.ts";
import { mergeEvidence } from "../../backend/server/proof.ts";

const word = () => "0x" + randomBytes(32).toString("hex");
const wallet = () => privateKeyToAccount(generatePrivateKey());
const pr = "https://github.com/example/test/pull/42";
const merged = {number:42,merged:true,merged_at:"2026-12-19T00:15:00Z",
  merge_commit_sha:"a".repeat(40),base:{repo:{private:false,full_name:"example/test"}}};
const git = value => async (url,options) => {
  assert.equal(url,"https://api.github.com/repos/example/test/pulls/42");
  assert.equal(options.redirect,"error");
  assert.equal(options.headers.Authorization,undefined);
  return Response.json(value);
};

test("merge evidence requires the named, merged public PR and a fixed origin", async()=>{
  assert.equal((await mergeEvidence(pr,git(merged))).sha,merged.merge_commit_sha);
  for (const invalid of [pr+"/files",pr+"?secret",pr.replace("github.com","example.org"),pr.replace("/test/","/../")]) {
    await assert.rejects(mergeEvidence(invalid,git(merged)),{status:400});
  }
  for (const invalid of [{number:1},{merged:false},{merged_at:null},{merge_commit_sha:"short"},
    {base:{repo:{private:true,full_name:"example/test"}}},{base:{repo:{private:false,full_name:"example/other"}}}]) {
    await assert.rejects(mergeEvidence(pr,git({...merged,...invalid})),{status:422});
  }
});

test("a signed report survives rotation, review, remediation, payout eligibility and joint disclosure",async t=>{
  const db = await isolatedDatabase(t);
  const { storeVerifiedProgram, syncRoles, confirmedRoles } = await import("../../backend/server/programs.ts");
  const { register, approveKey, submit, reports, updateReport, keysFor } = await import("../../backend/server/reports.ts");
  const { addNote, caseContext, handoff, resolveCase } = await import("../../backend/server/lifecycle.ts");
  const { editDisclosure, disclosures } = await import("../../backend/server/disclosures.ts");
  const [sponsor,original,author,next,other] = Array.from({length:5},wallet);
  const vault = wallet().address;
  const policy = {version:2,triager:original.address,settlement:300,cap:"3",title:"Example test",
    description:"Synthetic fixtures.",rules:"Use synthetic data.",scope:["Wallet"]};
  const first = testProgram({...policy,owner:sponsor.address,address:vault,deployHash:word(),firstBlock:"21",
    policyHash:policyHash(sponsor.address,policy),initialTriager:original.address,triagerEpoch:1});
  await storeVerifiedProgram(first);
  async function enroll(account) {
    const {privateKey,publicKey} = await generateKey({type:"curve25519",userIDs:[{name:"Test"}],format:"object"});
    const fingerprint = publicKey.getFingerprint();
    const signature = await account.signMessage({message:keyStatement(account.address,fingerprint,vault)});
    const record = {signature,armor:publicKey.armor()};
    await register(account.address,record,first);
    return {key:privateKey,record:{...record,fingerprint,wallet:account.address}};
  }
  const [a,b,c,d] = await Promise.all([author,original,next,sponsor].map(enroll));
  const approve = async (p,who) => {
    const fingerprint = who.record.fingerprint;
    const signature = await sponsor.signMessage({message:approvalStatement(p,fingerprint)});
    const registry = await (await approveKey(sponsor.address,{fingerprint,signature},p)).json();
    return registry.reviewer;
  };
  const id = randomUUID(), awardId = word(), deadline = Math.floor(Date.now()/1000)+1800;
  const signature = await author.signTypedData(awardConsentTypedData(vault,{recipient:author.address,awardId,nonce:1n,deadline:BigInt(deadline)}));
  const files = await readEvidence([new File([randomBytes(1024*1024)],"sample.txt",{type:"text/plain"})]);
  const fields = {title:"Private sample title",description:"An example report.",expected:"Refresh the page.",scope:"Wallet",severity:"Low",files};
  await approve(first,b);
  // A previously registered key must keep working after the customer label changed.
  const legacyKey = await sponsor.signMessage({message:[
    "Approve this triager key for CipherBounty reports.", "BSC Testnet (97)",
    "Escrow " + vault, "Sponsor " + sponsor.address, "Triager " + original.address,
    "Fingerprint " + b.record.fingerprint, "Triager epoch 1",
  ].join("\n")});
  await db.query("UPDATE programs SET approval_signature=$1 WHERE vault=$2",[legacyKey,vault]);
  const savedKey = (await (await keysFor(author.address,first)).json()).reviewer;
  assert.equal(savedKey.approval,legacyKey);
  const ciphertext = await sealReport(id,awardId,author.address,fields,a.key,savedKey,first);
  await submit(author.address,{id,ciphertext,consent:{awardId,nonce:"1",deadline,signature}},first,rpcFor(first));
  const one = async (account,p,view="mine") => (await reports(account.address,view,p,id)).json();
  const context = async (account,role = account === sponsor ? "customer" :
    account === next || account === original ? "triager" : "researcher") =>
    (await caseContext(account.address,rotated,id,role)).json();
  const reviewer = async (account,p) => (await reports(account.address,"inbox",p)).json();
  assert.equal((await reviewer(original,first))[0].ciphertext,null);
  assert.equal((await openReport(await one(original,first,"inbox"),b.key,first)).files[0].data===files[0].data,true);
  const rpc = { ...rpcFor(first),multicall:async()=>[original.address,next.address,2n,zeroAddress] };
  const rotated = await syncRoles(first,rpc);
  await t.test("only a confirmed assignment can hand off the old file after renewed key approval",async()=>{
    assert.equal(rotated.keyApproved,false);
    assert.equal(rotated.triagerEpoch,2);
    assert.equal((await db.query("SELECT count(*) FROM triager_approvals")).rows[0].count,"1");
    assert.equal((await (await keysFor(author.address,rotated)).json()).reviewer.approval,null);
    await assert.rejects(confirmedRoles(first,{...rpc,multicall:async ({blockNumber})=>
      blockNumber===100n ? rpc.multicall() : [original.address,original.address,1n,zeroAddress]}),{status:409});
    // Parallel queries can complete out of order. Identical assignments never roll the checkpoint back.
    const slower = {...rpc,getBlockNumber:async()=>99n};
    assert.deepEqual(await syncRoles(first,slower),rotated);
    assert.equal((await db.query("SELECT role_block FROM programs WHERE vault=$1",[vault])).rows[0].role_block,"100");
    await assert.rejects(syncRoles(first,{...slower,multicall:async()=>[original.address,original.address,1n,zeroAddress]}),{status:409});
    await assert.rejects(syncRoles(first,{...slower,multicall:async()=>[original.address,next.address,2n,other.address]}),{status:409});
    await assert.rejects(reviewer(original,rotated),{status:403});
    assert.deepEqual(await reviewer(next,rotated),[]);
    const old = await one(author,rotated);
    assert.equal(old.needsHandoff,true);
    await assert.rejects(handoff(author.address,rotated,id,{revision:1,ciphertext}),{status:409});
    const current = await approve(rotated,c);
    await assert.rejects(handoff(author.address,rotated,id,{revision:1,ciphertext}),{status:400});
    const newBox = await sealReport(id,awardId,author.address,await openReport(old,a.key,rotated),a.key,current,rotated);
    await handoff(author.address,rotated,id,{revision:1,ciphertext:newBox});
    await assert.rejects(handoff(author.address,rotated,id,{revision:1,ciphertext:newBox}),{status:409});
    const report = await one(next,rotated,"inbox");
    assert.equal(report.needsHandoff,false);
    assert.equal((await openReport(report,c.key,rotated)).files[0].data===files[0].data,true);
    await assert.rejects(openReport(report,b.key,rotated));
    await assert.rejects(one(sponsor,rotated),{status:404});
    assert.ok(!newBox.includes(fields.title) && !newBox.includes(files[0].name));
    assert.equal((await db.query("SELECT count(*) FROM triager_approvals")).rows[0].count,"2");
  });

  await t.test("separate signed notes are available only to the intended pair", async()=>{
    const decision = (state,revision) => updateReport(next.address,id,"decision",{state,revision},rotated,rpcFor(rotated));
    await assert.rejects(decision("In review",1),{status:409});
    await decision("In review",2);
    const note = async (body,target) => addNote(next.address,rotated,id,{kind:body.kind,ciphertext:
      await sealMessage(id,vault,next.address,target.wallet,2,body,c.key,target)});
    const feedback = {kind:"feedback",text:"Synthetic reviewer response."};
    const suggestion = {kind:"recommendation",text:"Internal recommendation.",severity:"Medium",amount:"1"};
    await assert.rejects(note(suggestion,d.record),{status:409});
    await assert.rejects(note(feedback,d.record),{status:400});
    await note(feedback,a.record);
    await decision("Accepted",3);
    await note(suggestion,d.record);
    await assert.rejects(note(suggestion,d.record),{status:409});
    const inbox = await context(next), owner = await context(sponsor), writer = await context(author);
    assert.equal(inbox.notes.length,2);
    assert.equal(owner.notes.length,1);
    assert.equal(writer.notes.length,1);
    assert.deepEqual(await openMessage(id,vault,owner.notes[0],d.key),suggestion);
    assert.deepEqual(await openMessage(id,vault,writer.notes[0],a.key),feedback);
    await assert.rejects(openMessage(id,vault,owner.notes[0],a.key));
    await assert.rejects(openMessage(randomUUID(),vault,writer.notes[0],a.key));
    await assert.rejects(context(original),{status:404});
    await assert.rejects(context(other),{status:404});
    await assert.rejects(context(next,"researcher"),{status:403});
    await assert.rejects(context(sponsor,"triager"),{status:403});
    await assert.rejects(context(author,"customer"),{status:403});
    assert.ok(!JSON.stringify(owner).includes(fields.title));
  });

  await t.test("remediation and closure preserve claimability and isolate merge evidence",async()=>{
    const fix = (who,action,revision,url) => resolveCase(who.address,rotated,id,action,{revision,url},u=>mergeEvidence(u,git(merged)));
    await assert.rejects(fix(author,"remediate",4),{status:403});
    await fix(sponsor,"remediate",4,pr);
    await assert.rejects(fix(sponsor,"close",5),{status:403});
    await fix(author,"close",5);
    const current = await context(author);
    assert.equal(current.proof.sha,merged.merge_commit_sha);
    assert.deepEqual(current.events.map(e=>e.state),["Submitted","Submitted","In review","Accepted","Remediated","Closed"]);
    assert.equal((await (await reports(author.address,"rewards",rotated)).json())[0].state,"Closed");
    assert.equal((await (await reports(sponsor.address,"funding",rotated)).json())[0].state,"Closed");
    assert.deepEqual(await (await disclosures(rotated)).json(),[]);
  });

  await t.test("draft revision, dual wallet approval, withdrawal and exact-text publication",async()=>{
    const edit = (who,body) => editDisclosure(who.address,rotated,id,body);
    const publication = async () => (await disclosures(rotated)).json();
    const text = "The synthetic display problem has been resolved.";
    const draft = async revision => {
      const salt = word(), digest = disclosureDigest(text,salt);
      const ciphertext = await sealMessage(id,vault,author.address,sponsor.address,revision,
        {kind:"disclosure",text,salt},a.key,d.record);
      await edit(author,{action:"draft",revision,digest,ciphertext});
      return {revision,digest,salt};
    };
    const approve = async (who,{revision,digest}) => {
      const message = publicationStatement(rotated,id,author.address,revision,digest);
      const signature = await who.signMessage({message});
      await edit(who,{action:"approve",revision,digest,signature});
      return signature;
    };
    const first = await draft(1);
    const draftView = (await context(sponsor)).disclosure;
    assert.equal((await openMessage(id,vault,draftView,d.key)).text,text);
    assert.equal((await context(next)).disclosure,undefined);
    assert.ok(!JSON.stringify(draftView).includes(text));
    await assert.rejects(edit(next,{}),{status:403});
    const oldSignature = await approve(author,first);
    await assert.rejects(edit(sponsor,{action:"publish",...first,text}),{status:409});
    await approve(sponsor,first);
    const second = await draft(2);
    const current = (await context(author)).disclosure;
    assert.equal(current.authorApproved,false);
    assert.equal(current.sponsorApproved,false);
    await assert.rejects(edit(author,{action:"approve",revision:2,digest:second.digest,signature:oldSignature}),{status:403});
    await approve(author,second);
    await approve(sponsor,second);
    await edit(sponsor,{action:"withdraw",revision:2,digest:second.digest});
    await assert.rejects(edit(author,{action:"publish",...second,text}),{status:409});
    assert.deepEqual(await publication(),[]);
    await approve(sponsor,second);
    await assert.rejects(edit(author,{action:"publish",...second,text:text+" Oops"}),{status:400});
    // The researcher approved before the rename, the customer afterwards.
    const previous = async digest => author.signMessage({message:[
      "I approve public release of this exact redacted summary on CipherBounty.",
      "BSC Testnet (97)", "Escrow " + vault, "Report " + id, "Sponsor " + sponsor.address,
      "Researcher " + author.address, "Revision 2", "Digest " + digest,
    ].join("\n")});
    const restoreApproval = async digest => db.query("UPDATE disclosures SET author_signature=$1 WHERE report_id=$2",
      [await previous(digest), id]);
    await restoreApproval(first.digest);
    await assert.rejects(edit(author,{action:"publish",...second,text}),{status:409});
    await restoreApproval(second.digest);
    await edit(author,{action:"publish",...second,text});
    const [article] = await publication();
    assert.deepEqual(Object.keys(article).sort(),["date","text"]);
    assert.equal(article.text,text);
    await assert.rejects(draft(3),{status:409});
    assert.equal((await context(sponsor)).disclosure.published,text);
    assert.notEqual(second.digest,zeroHash);
  });

  await t.test("restore a signed report and disclosure without reviving sessions or login challenges",async()=>{
    await db.query("INSERT INTO sessions VALUES('fixture',$1,'local',now()+interval '1 hour','researcher')",[author.address]);
    await db.query("INSERT INTO challenges VALUES('fixture',$1,'nonce','message','local',now()+interval '1 hour')",[author.address]);
    const tx = word(), block = word();
    await db.query("INSERT INTO index_checkpoints VALUES($1,1234,$2)",[vault,block]);
    await db.query(`INSERT INTO chain_events(vault,tx_hash,log_index,block_number,block_hash,action,outcome,paid_award)
      VALUES($1,$2,0,1234,$3,'Claim','Paid',$4)`,[vault,tx,block,awardId]);
    await restoredCopy(db, async copy=>{
      for(const table of ["sessions","challenges"]) {
        assert.equal((await copy.query("SELECT 1 FROM "+table)).rowCount,0);
        assert.equal((await db.query("SELECT 1 FROM "+table)).rowCount,1);
      }
      for(const table of ["programs","report_keys","triager_approvals","report_events","report_notes",
        "disclosures","index_checkpoints","chain_events","reports"]) {
        const query = "SELECT md5(row_to_json(r)::text) AS digest FROM "+table+" r ORDER BY 1";
        const expected = (await db.query(query)).rows;
        assert.ok(expected.length,table);
        assert.deepEqual((await copy.query(query)).rows,expected,table);
      }
      const { rows:[report] } = await copy.query(`SELECT id,author,award_id AS "awardId",ciphertext,
        json_build_object('wallet',k.wallet,'armor',k.armor,'fingerprint',k.fingerprint,'signature',k.signature) AS "authorKey"
        FROM reports r JOIN report_keys k ON k.vault=r.vault AND k.wallet=r.author WHERE id=$1`,[id]);
      const reopened = await openReport(report,c.key,rotated);
      assert.ok(reopened.files[0].data === files[0].data);
      assert.ok(reopened.title === fields.title);
      await assert.rejects(openReport(report,b.key,rotated));
    });
  });
});
