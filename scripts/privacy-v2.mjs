import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { keccak256, toHex } from "viem";
import { sealReport, openReport, sealMessage, openMessage, makeKey, unlock } from "../apps/web/src/lib/seal.ts";
import { parseEnvelope } from "../apps/web/src/server/envelope.ts";
import { approvalStatement, keyStatement } from "../apps/web/src/lib/program.ts";
import { checkRequest } from "../apps/web/src/lib/preview.ts";

const target = new URL("../packages/chain/privacy-v2.json", import.meta.url);
const roles = ["outsider", "owner", "triager", "researcher"];
const output = execFileSync("forge", ["test", "--offline", "--color", "never",
  "--match-contract", "^ProgramEscrowV2Test$", "--match-test", "^test_Playground", "-vv"], {encoding:"utf8"});
for (const name of ["Cases","Permissions"]) assert.ok(output.includes("[PASS] test_Playground" + name + "()"));
const values = key => Array.from(output.matchAll(new RegExp("^ +"+key+": ([a-z0-9 ]+)$","gm")),m=>m[1].trim());
const requests = values("request");
assert.deepEqual(requests,["10","60","70","120"]);
const statuses = values("status"), balances = values("available");
assert.equal(statuses.length,requests.length);
assert.equal(balances.length,requests.length);
const cases = requests.map((amount,i) => {
  const actual = { amount, status:Number(statuses[i]), remaining:balances[i] };
  assert.deepEqual(checkRequest(amount),actual);
  return actual;
});
const permissions = {};
for (const field of ["budget","reward","paid","earnings"]) {
  const result = values(field);
  assert.equal(result.length,1);
  const readers = result[0].split(" ");
  assert.deepEqual(readers,roles.filter(role=>readers.includes(role)));
  permissions[field] = readers;
}

// Check the browser's two envelope types with disposable keys. Successful reads
// verify contents and signature. A failed read alone cannot establish exclusion.
const account = () => privateKeyToAccount(generatePrivateKey());
const vault = account().address;
const identities = {};
for (const role of roles) {
  const wallet = account();
  const passphrase = randomBytes(24).toString("hex");
  const key = await unlock((await makeKey(passphrase)).privateKey,passphrase);
  const fingerprint = key.getFingerprint();
  const signature = await wallet.signMessage({message:keyStatement(wallet.address,fingerprint,vault)});
  identities[role] = {wallet,key, record:{wallet:wallet.address, fingerprint, signature, armor:key.toPublic().armor()}};
}
const {owner,triager,researcher} = identities;
const project = {address:vault,owner:owner.wallet.address,triager:triager.wallet.address,
  triagerEpoch:1,version:2,scope:["Claim confirmation"]};
triager.record.approval = await owner.wallet.signMessage({message:approvalStatement(project,triager.record.fingerprint)});
const id = randomUUID(), awardId = keccak256(toHex("synthetic award B"));
const fields = { title:"Sample receipt",scope:project.scope[0],severity:"Low",
  description:"A synthetic confirmation.",expected:"Display the receipt.",
  files:[{name:"receipt.txt",type:"text/plain",data:btoa("Synthetic test receipt")}] };
const author = researcher.wallet.address;
const report = {id,awardId,author,authorKey:researcher.record,
  ciphertext:await sealReport(id,awardId,author,fields,researcher.key,triager.record,project)};
const body = {kind:"recommendation",amount:"10",severity:"Low",text:"Synthetic review."};
const suggestion = {kind:body.kind,sender:project.triager,recipient:project.owner,senderKey:triager.record,version:1,
  ciphertext:await sealMessage(id,vault,project.triager,project.owner,1,body,triager.key,owner.record)};
async function checkEnvelope(item, expected, allowed, read) {
  const envelope = await parseEnvelope(item.ciphertext);
  assert.ok(envelope);
  const verified = [];
  for (const role of roles) {
    const {key} = identities[role];
    const keyId = (await key.getEncryptionKey()).getKeyID().toHex();
    const included = envelope.recipients.includes(keyId);
    assert.equal(included,allowed.includes(role));
    if (included) {
      assert.deepEqual(await read(key),expected);
      verified.push(role);
    } else await assert.rejects(read(key),/Could not verify/);
  }
  return verified;
}
permissions.report = await checkEnvelope(report,fields,["triager","researcher"],key=>openReport(report,key,project));
permissions.recommendation = await checkEnvelope(suggestion,body,["owner","triager"],key=>openMessage(id,vault,suggestion,key));
const result = { cases, permissions };
if (process.argv.includes("--write")) writeFileSync(target, JSON.stringify(result,null,2)+"\n");
else assert.deepEqual(result,JSON.parse(readFileSync(target,"utf8")));
console.table(cases);
console.table(Object.fromEntries(Object.entries(permissions).map(([field,readers]) =>
  [field,Object.fromEntries(roles.map(role=>[role,readers.includes(role) ? "allowed" : "denied"]))])));
