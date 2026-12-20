import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createMessage, encrypt, readPrivateKey } from "openpgp";
import { makeKey, openReport, sealReport, unlock } from "../src/lib/seal.ts";
import { approvalStatement, escrow, keyStatement, triager } from "../../backend/shared/program.ts";
import { publicationStatement } from "../../backend/shared/correspondence.ts";
import { parseEnvelope } from "../../backend/server/envelope.ts";
import { awardConsentTypedData } from "../../backend/packages/chain/src/input.ts";
import { verifyTypedData } from "viem";

const passphrase = () => randomBytes(24).toString("hex");
const word = () => "0x" + randomBytes(32).toString("hex");

test("both wallet approval prompts identify the program owner as Customer",()=>{
  const project = { address: escrow.address, owner: privateKeyToAccount(generatePrivateKey()).address, triager };
  for (const message of [approvalStatement(project, "sample"),publicationStatement(project,randomUUID(),triager,1,word())]) {
    assert.ok(message.split("\n").includes("Customer " + project.owner));
    assert.ok(!message.includes("Sponsor "));
  }
});

test("backup and unlock are bound to the enrolled key", async () => {
  const pass = passphrase();
  const { privateKey } = await makeKey(pass);
  const locked = await readPrivateKey({ armoredKey: privateKey });
  assert.equal(locked.isDecrypted(), false);
  const key = await unlock(privateKey, pass, locked.getFingerprint());
  assert.equal(key.isDecrypted(), true);
  await assert.rejects(unlock(privateKey, passphrase()));
  await assert.rejects(unlock(privateKey, pass, "wrong fingerprint"));
  await assert.rejects(unlock(key.armor(), pass));
});

test("server preserves a signed two-recipient message without ever having its private keys", async () => {
  const [author, reviewer, other] = await Promise.all([0, 1, 2].map(async () => {
    const pass = passphrase();
    return unlock((await makeKey(pass)).privateKey, pass);
  }));
  const account = privateKeyToAccount(generatePrivateKey());
  const id = randomUUID(), awardId = word();
  const fields = {
    title: "Synthetic report test", scope: "Reward workflow", severity: "Low",
    description: "Example ".repeat(580).trim(), expected: "Show the new state.",
  };
  const text = JSON.stringify({ id, awardId, account: account.address, vault: escrow.address, fields });
  const encrypted = async (recipients) => encrypt({ message: await createMessage({ text }),
    signingKeys: author, encryptionKeys: recipients.map(k => k.toPublic()), format: "armored" });
  const ciphertext = await encrypted([author, reviewer]);
  const stored = await parseEnvelope(ciphertext);
  assert.equal(stored?.recipients.length, 2);
  assert.equal(stored.ciphertext.includes(fields.title), false);
  const fingerprint = author.getFingerprint();
  const report = { id, awardId, author: account.address, ciphertext: stored.ciphertext,
    authorKey: { wallet: account.address, armor: author.toPublic().armor(), fingerprint,
      signature: await account.signMessage({ message: keyStatement(account.address, fingerprint) }) } };
  assert.deepEqual(await openReport(report, author), fields);
  assert.deepEqual(await openReport(report, reviewer), fields);
  await assert.rejects(openReport(report, other));
  await assert.rejects(openReport({ ...report, awardId: word() }, reviewer));
  await assert.rejects(openReport({ ...report, id: randomUUID() }, reviewer));
  await assert.rejects(openReport({ ...report, author: triager }, reviewer));
  await assert.rejects(sealReport(id, awardId, account.address, fields, author, report.authorKey));
  for (const invalid of [text, ciphertext + "unexpected", await encrypted([author]),
    await encrypted([author, reviewer, other]), (await createMessage({ text })).armor()]) {
    assert.equal(await parseEnvelope(invalid), null);
  }
});

test("custom scope, triager signature, sponsor approval and report contents stay bound to one program",async()=>{
  const identity = () => privateKeyToAccount(generatePrivateKey());
  const owner = identity(), reviewer = identity(), writer = identity();
  const project = { address:identity().address,owner:owner.address,triager:reviewer.address,scope:["Checkout  form"] };
  const other = { ...project,address:identity().address };
  const key = async () => {
    const pass = passphrase();
    return unlock((await makeKey(pass)).privateKey,pass);
  };
  const [author,triage] = await Promise.all([key(),key()]);
  const register = async (wallet,key,vault) => ({
    wallet:wallet.address,armor:key.toPublic().armor(),fingerprint:key.getFingerprint(),
    signature:await wallet.signMessage({message:keyStatement(wallet.address,key.getFingerprint(),vault)}),
  });
  const approve = p => owner.signMessage({message:approvalStatement(p,triage.getFingerprint())});
  const record = await register(reviewer,triage,project.address);
  const id = randomUUID(), awardId = word();
  const fields = { title:"Test checkout", scope:project.scope[0], severity:"Low",
    description:"A synthetic test case.",expected:"Show a confirmation." };
  const seal = (key, data=fields) => sealReport(id,awardId,writer.address,data,author,key,project);
  await assert.rejects(seal(record),/approve/);
  await assert.rejects(seal({...record,approval:await approve(other)}),/approve/);
  const approved = {...record,approval:await approve(project)};
  await assert.rejects(seal(approved,{...fields,scope:"Reward workflow"}),/Complete each field/);
  await assert.rejects(seal({...await register(reviewer,triage,other.address),approval:approved.approval}),/verification failed/);
  const report = { id,awardId,author:writer.address,ciphertext:await seal(approved),
    authorKey:await register(writer,author,project.address) };
  assert.deepEqual(await openReport(report,triage,project),fields);
  assert.deepEqual(await openReport(report,author,project),fields);
  // Even identical participants and keys registered in both vaults cannot move a sealed report.
  await assert.rejects(openReport({...report,authorKey:await register(writer,author,other.address)},triage,other));
});

test("consent signature belongs to this recipient, escrow, network and random reward reference", async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const typed = awardConsentTypedData(escrow.address, {
    awardId: word(), recipient: account.address, nonce: 1n, deadline: BigInt(Math.floor(Date.now()/1000) + 300),
  });
  const signature = await account.signTypedData(typed);
  const verify = (overrides = {}) => verifyTypedData({ ...typed, ...overrides, address: account.address, signature });
  assert.equal(await verify(), true);
  assert.equal(await verify({ domain: { ...typed.domain, chainId: 56 } }), false);
  assert.equal(await verify({ domain: { ...typed.domain, verifyingContract: triager } }), false);
  assert.equal(await verify({ message: { ...typed.message, recipient: triager } }), false);
  assert.equal(await verify({ message: { ...typed.message, awardId: word() } }), false);
});
