import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { readMessage } from "openpgp";
import { sandbox } from "../../backend/shared/program.ts";
import { assignment, draftExpiry, draftKey, purgeExpiredDrafts, reportDraft } from "../src/lib/report-draft.ts";
import { makeKey, unlock } from "../src/lib/seal.ts";

async function key() {
  const pass = randomBytes(16).toString("hex");
  return unlock((await makeKey(pass)).privateKey, pass);
}

function data(title) {
  const body = new FormData();
  for (const field of ["description", "expected"]) body.set(field, "");
  body.set("title", title);
  body.set("evidence", new File(["Synthetic details"], "receipt.txt", {type:"text/plain"}));
  return body;
}

function device(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  const values = new Map();
  const storage = {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: name => values.get(name) ?? null,
    setItem: (name,value) => values.set(name,value),
    removeItem: name => values.delete(name),
  };
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:storage});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis,"localStorage",previous);
    else delete globalThis.localStorage;
  });
  return storage;
}

test("drafts preserve partial text and files for only their author, wallet and program", async t => {
  const storage = device(t);
  const [writer,other] = await Promise.all([key(),key()]);
  const user = sandbox.owner;
  const name = draftKey(sandbox.address,user);
  const original = reportDraft(sandbox,user,writer);
  assert.equal(await original.load(),undefined);
  await original.save(data("Unsent synthetic title"));
  const raw = storage.getItem(name);
  const {ciphertext,expires} = JSON.parse(raw);
  for (const text of ["Unsent synthetic title","receipt.txt","Synthetic details"]) assert.ok(!raw.includes(text));
  assert.equal((await readMessage({armoredMessage:ciphertext})).getEncryptionKeyIDs().length,1);
  const rotated = {...sandbox,triagerEpoch:2};
  const loaded = await reportDraft(rotated,user,writer).load();
  assert.equal(loaded.fields.title,"Unsent synthetic title");
  assert.equal(loaded.fields.scope, "");
  assert.equal(loaded.fields.severity, "");
  assert.equal(loaded.fields.files[0].name,"receipt.txt");
  assert.equal(atob(loaded.fields.files[0].data),"Synthetic details");
  assert.equal(loaded.reviewer,assignment(sandbox));
  assert.notEqual(loaded.reviewer,assignment(rotated));
  await assert.rejects(reportDraft(sandbox,user,other).load());
  for (const [project,wallet] of [[sandbox,sandbox.triager],[{...sandbox,address:sandbox.triager},user]]) {
    const otherDraft = reportDraft(project,wallet,writer);
    assert.equal(await otherDraft.load(),undefined);
    storage.setItem(draftKey(project.address,wallet),raw);
    await assert.rejects(otherDraft.load());
  }
  storage.setItem(name,JSON.stringify({ciphertext,expires:expires + 1}));
  await assert.rejects(reportDraft(sandbox,user,writer).load());
  storage.setItem(name,raw);
  t.mock.method(Date,"now",()=>expires);
  assert.equal(await reportDraft(sandbox,user,writer).load(),undefined);
  assert.equal(storage.getItem(name),null);
});

test("submission identity survives reload and edits only inside the signed author draft", async t => {
  const storage = device(t);
  const writer = await key();
  const name = draftKey(sandbox.address,sandbox.owner);
  const tab = () => reportDraft(sandbox,sandbox.owner,writer);
  const identity = { id:crypto.randomUUID(), consent:{
    awardId:"0x"+randomBytes(32).toString("hex"), nonce:"12345678912777",
    deadline:Math.floor(Date.now()/1000)+86400,signature:"0x"+randomBytes(65).toString("hex"),
  }};
  assert.equal(draftExpiry(name),null);
  await tab().save(data("Pending delivery"),identity);
  const raw = storage.getItem(name);
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(),["ciphertext","expires"]);
  assert.ok(draftExpiry(name) > Date.now());
  for (const value of [identity.id,identity.consent.nonce,identity.consent.awardId,identity.consent.signature]) {
    assert.ok(!raw.includes(value));
  }
  const reopened = tab();
  assert.deepEqual((await reopened.load()).attempt,identity);
  await reopened.save(data("Updated draft"));
  assert.deepEqual((await tab().load()).attempt,identity);
  reopened.clear();
  assert.equal(draftExpiry(name),null);
  const interrupted = reopened.save(data("Signing"),identity);
  reopened.clear();
  await assert.rejects(interrupted,/draft changed while saving/);
  assert.equal(draftExpiry(name),null);
  await reopened.save(data("Next report"));
  assert.equal((await tab().load()).attempt,undefined);
});

test("startup cleans expired drafts even when their programs have closed", t => {
  const storage = device(t);
  const expired = JSON.stringify({expires:Date.now()-1,ciphertext:"sealed"});
  const fresh = JSON.stringify({expires:Date.now()+60000,ciphertext:"sealed"});
  const a = draftKey(sandbox.address,sandbox.owner);
  const b = draftKey(sandbox.address,sandbox.triager);
  const c = draftKey(sandbox.triager,sandbox.owner);
  const d = draftKey(sandbox.triager,sandbox.triager);
  storage.setItem(a,expired);
  storage.setItem(b,"malformed");
  storage.setItem(c,fresh);
  storage.setItem(d,expired);
  storage.setItem("other",expired);
  assert.equal(draftExpiry(a),null);
  assert.equal(draftExpiry(b),0);
  purgeExpiredDrafts();
  assert.equal(storage.getItem(a),null);
  assert.equal(storage.getItem(b),"malformed");
  assert.equal(storage.getItem(c),fresh);
  assert.equal(storage.getItem(d),null);
  assert.equal(storage.getItem("other"),expired);
});

test("reopening during a failed autosave restores the previous snapshot", async t => {
  device(t);
  const secret = await key();
  const first = reportDraft(sandbox,sandbox.owner,secret);
  await first.save(data("Saved"));
  const pending = data("Unsaved");
  pending.set("evidence",new File([],"empty.txt",{type:"text/plain"}));
  const next = reportDraft(sandbox,sandbox.owner,secret);
  const [,loaded] = await Promise.all([
    assert.rejects(first.save(pending),/nonempty files/),
    next.load(),
  ]);
  assert.equal(loaded.fields.title,"Saved");
  pending.delete("evidence");
  await next.save(pending);
  const restored = await next.load();
  assert.equal(restored.fields.title,"Unsaved");
  assert.equal(restored.fields.files,undefined);
});

test("a late write cannot restore a discarded draft or overwrite a newer tab", async t => {
  const storage = device(t);
  const secret = await key();
  const name = draftKey(sandbox.address,sandbox.owner);
  const tab = () => reportDraft(sandbox,sandbox.owner,secret);
  const a = tab(), b = tab();
  await Promise.all([a.load(),b.load()]);
  await Promise.all([a.save(data("Earlier")),a.save(data("Later"))]);
  await assert.rejects(b.save(data("Stale")),/another tab/);
  assert.throws(()=>b.clear(),/another tab/);
  assert.equal((await tab().load()).fields.title,"Later");
  const quota = t.mock.method(storage,"setItem",()=>{ throw Error("Storage full"); });
  await assert.rejects(a.save(data("Unsaved edit")),/Storage full/);
  assert.equal((await tab().load()).fields.title,"Later");
  quota.mock.restore();
  await a.save(data("Retried"));
  assert.equal((await tab().load()).fields.title,"Retried");
  const write = a.save(data("Discard me"));
  a.clear();
  await write;
  assert.equal(storage.getItem(name),null);
});
