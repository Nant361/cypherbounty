// Production Next.js, three browser contexts and an isolated PostgreSQL database.
// Only escrow state is synthetic. The sign-in flow, notes, decisions and publication use the real API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { hexToString, isAddressEqual } from "viem";
import { awardConsentTypedData } from "../../backend/packages/chain/src/input.ts";
import { keyStatement, approvalStatement } from "../../backend/shared/program.ts";
import { policyHash } from "../../backend/shared/policy.ts";
import { makeKey, sealReport, unlock } from "../src/lib/seal.ts";
import { publicationStatement } from "../../backend/shared/correspondence.ts";
import { testProgram, isolatedDatabase, rpcFor } from "./isolated.mjs";
import { launch, button, connect, injectWallet, signIn } from "./browser.mjs";
import { layout, accessible, screenshot } from "./checks.mjs";
import { awardChain } from "./v2-chain.mjs";

const origin = "http://127.0.0.1:3098";
const word = () => "0x"+randomBytes(32).toString("hex");
const account = () => privateKeyToAccount(generatePrivateKey());
const feedback = "The session label has been confirmed.";
const suggestion = "A small synthetic reward is appropriate.";
const summary = "The test interface now refreshes its confirmation label.";
const updated = "The test interface now refreshes its label once payment is confirmed.";
const title = "Private synthetic finding";

async function fixture() {
  // Load server modules only after isolatedDatabase selects the disposable database.
  const { storeVerifiedProgram } = await import("../../backend/server/programs.ts");
  const { register,approveKey,submit } = await import("../../backend/server/reports.ts");
  const [author,sponsor,triager] = [account(),account(),account()];
  const address = account().address;
  const policy = {title:"Isolated fixture",triager:triager.address,cap:"3",settlement:86400,scope:["Receipt"],
    description:"Local test for encrypted disclosure.",rules:"Synthetic reports only."};
  const project = testProgram({...policy,owner:sponsor.address,address,firstBlock:"1",deployHash:word(),
    policyHash:policyHash(sponsor.address,policy)});
  await storeVerifiedProgram(project);
  async function identity(wallet) {
    const pass = randomBytes(22).toString("hex");
    const keys = await makeKey(pass);
    const key = await unlock(keys.privateKey,pass);
    const fingerprint = key.getFingerprint();
    const signature = await wallet.signMessage({message:keyStatement(wallet.address,fingerprint,address)});
    await register(wallet.address,{armor:keys.publicKey,signature},project);
    return {wallet,pass,key,fingerprint,backup:keys.privateKey};
  }
  const [writer,owner,reviewer] = await Promise.all([author,sponsor,triager].map(identity));
  const {fingerprint} = reviewer;
  const approval = await sponsor.signMessage({message:approvalStatement(project,fingerprint)});
  const registry = await (await approveKey(sponsor.address,{fingerprint,signature:approval},project)).json();
  const id = randomUUID(), awardId = word(), deadline = Math.floor(Date.now()/1000)+3600;
  const signature = await author.signTypedData(awardConsentTypedData(address,
    {recipient:author.address,awardId,nonce:1n,deadline:BigInt(deadline)}));
  const ciphertext = await sealReport(id,awardId,author.address,{title,scope:"Receipt",severity:"Low",
    description:"Awaiting a simulated receipt.",expected:"Show the final result."},writer.key,registry.reviewer,project);
  await submit(author.address,{id,ciphertext,consent:{awardId,deadline,nonce:"1",signature}},project,rpcFor(project));
  return {writer,owner,reviewer,id,project};
}

test("three signed-in browsers keep the reviews separate and require fresh consent for edited text",
  {timeout:120000},async t=>{
  const db = await isolatedDatabase(t);
  const {writer,owner,reviewer,id,project} = await fixture();
  const path = "/programs/"+project.address;
  const api = origin+"/api"+path;
  const network = await awardChain("",project,writer.wallet.address,origin);
  const server = spawn(process.execPath,["--import","./frontend/tests/disclosure-rpc.mjs",
    "node_modules/next/dist/bin/next","start","frontend","-H","127.0.0.1","-p","3098"],
    {env:{...process.env,CB_DISCLOSURE_RPC:network.url,CIPHERBOUNTY_ORIGIN:origin,NEXT_TELEMETRY_DISABLED:"1"},stdio:"ignore"});
  let browser;
  const unexpected = [], signatures = [], actions = [];
  try {
    for (let i=0;i<100;i++) {
      if (server.exitCode !== null) throw Error("Could not start the isolated app on port 3098.");
      const programs = await fetch(origin+"/api/programs").then(r=>r.json()).catch(()=>[]);
      if (Array.isArray(programs) && programs.some(p=>p.address===project.address)) break;
      if (i===99) throw Error("The test registry did not become available.");
      await delay(150);
    }
    browser = await launch();
    async function login({wallet,pass,backup},role) {
      const context = await browser.newContext({viewport:{width:390,height:900},reducedMotion:"reduce"});
      const p = await context.newPage();
      p.setDefaultTimeout(12000);
      p.on("pageerror",e=>unexpected.push(e.name));
      await injectWallet(p,wallet.address,async(method,params)=>{
        if (method!=="personal_sign" || !isAddressEqual(wallet.address,params[1])) {
          unexpected.push(method);
          throw Error("The test wallet can only sign messages");
        }
        const message = hexToString(params[0]);
        if (message.startsWith(origin+" wants you to sign in with your Ethereum account:")) {
          assert.ok(message.includes("URI: "+origin+"\nVersion: 1\nChain ID: 97\n"));
        } else {
          const {rows:[draft]} = await db.query("SELECT revision,digest FROM disclosures WHERE report_id=$1",[id]);
          assert.equal(message,publicationStatement(project,id,writer.wallet.address,draft.revision,draft.digest));
          signatures.push([role,draft.revision]);
        }
        return wallet.signMessage({message});
      },97,origin);
      // Browser chain queries stay local. No provider or funded account is used in this test.
      await p.route(/^https:\/\//,route=>route.abort());
      await p.route(api,r=>r.fulfill({json:{project,phase:"Open",cap:project.cap,block:"100",
        settlement:86400,timestamp:Math.floor(Date.now()/1000),refundAfter:0,pending:null,keyApproved:true}}));
      p.on("request",request=>{
        if (!request.url().startsWith(api+"/reports") || request.method()!=="POST") return;
        const body = request.postDataJSON();
        if (body.action) actions.push(body.action);
        for (const text of [feedback,suggestion,title,summary,updated]) {
          if (JSON.stringify(body).includes(text) && !(body.action==="publish" && text===updated)) {
            unexpected.push("Early plaintext");
          }
        }
      });
      await connect(p,path+(role==="writer"?"/reports":"/workspace"),origin,
        role==="writer" ? "Researcher" : role==="reviewer" ? "Triager" : "Customer");
      await signIn(p);
      if (role==="owner") await button(p,"Reviews").click();
      await p.locator("input[name=backup]").setInputFiles({
        name:"test.asc",mimeType:"application/pgp-keys",buffer:Buffer.from(backup),
      });
      await p.locator("[name=passphrase]").fill(pass);
      await button(p,"Restore key").click();
      await p.locator("button.item").click();
      await p.locator(".review-log").waitFor();
      return p;
    }

    const reviewerPage = await login(reviewer,"reviewer");
    await button(reviewerPage,"Start review").click();
    await button(reviewerPage,"Write feedback").click();
    await reviewerPage.locator("textarea[name=note]").fill(feedback);
    await reviewerPage.locator("button.item").click();
    await reviewerPage.locator("button.item").click();
    await reviewerPage.getByText(/Restored encrypted edits/).waitFor();
    assert.equal(await reviewerPage.locator("textarea[name=note]").inputValue(),feedback);
    assert.equal(await reviewerPage.evaluate(value=>JSON.stringify(sessionStorage).includes(value),feedback),false);
    await button(reviewerPage,"Send feedback").click();
    await button(reviewerPage,"Read note").waitFor();
    await button(reviewerPage,"Accept report").click();
    await button(reviewerPage,"Confirm acceptance").click();
    await button(reviewerPage,"Recommend a reward").click();
    await reviewerPage.locator("[name=severity]").selectOption("Low");
    await reviewerPage.locator("[name=amount]").fill("1");
    await reviewerPage.locator("textarea[name=note]").fill(suggestion);
    await button(reviewerPage,"Send recommendation").click();
    await button(reviewerPage,"Read note").nth(1).waitFor();
    const s = await login(owner,"owner");
    await button(s,"Read note").click();
    await s.getByText(suggestion,{exact:true}).waitFor();
    await button(s,"Use suggested amount").waitFor();
    assert.equal(await s.getByText(title,{exact:true}).count(),0);
    assert.equal(await s.getByText("Researcher feedback",{exact:true}).count(),0);
    await button(s,"Mark remediated").click();
    await button(s,"Confirm remediation").click();
    await button(s,"Draft summary").waitFor();
    const a = await login(writer,"writer");
    await button(a,"Read note").click();
    await a.getByText(feedback,{exact:true}).waitFor();
    assert.equal(await a.getByText("Reward recommendation",{exact:true}).count(),0);
    await button(a,"Confirm fix and close").click();
    await button(a,"Close report").click();
    await a.locator(".review-log").getByText("Closed",{exact:true}).waitFor();

    const publicSummaries = async () => (await fetch(api+"/disclosures")).json();
    const open = async (p,text) => {
      await button(p,"Read encrypted draft").click();
      await p.getByText(text,{exact:true}).waitFor();
    };
    const sign = async p=>{
      await button(p,"Sign approval").click();
      await button(p,"Withdraw approval").waitFor();
    };
    const save = async (p,text)=>{
      await p.locator("textarea").fill(text);
      await button(p,"Save encrypted draft").click();
      await open(p,text);
    };
    await button(s,"Draft summary").click();
    await s.locator("textarea").fill(updated);
    await button(a,"Draft summary").click();
    await save(a,summary);
    await sign(a);
    assert.equal(await button(a,"Review publication").count(),0);
    await button(s,"Sync review").click();
    await button(s,"Read latest revision").click();
    await s.getByText(summary,{exact:true}).waitFor();
    assert.equal(await s.locator("textarea").inputValue(),updated);
    assert.equal(await s.evaluate(value=>JSON.stringify(sessionStorage).includes(value),updated),false);
    assert.ok(await button(s,"Save encrypted draft").isDisabled());
    await layout(s);
    await screenshot(s,"review-conflict-390");
    s.once("dialog",dialog=>dialog.accept());
    await button(s,"Use latest revision").click();
    await sign(s);
    await button(s,"Review publication").waitFor();
    assert.deepEqual(await publicSummaries(),[]);
    await button(s,"Edit summary").click();
    await button(a,"Edit summary").click();
    const ownChange = "Local wording retained while the other editor saves.";
    await a.locator("textarea").fill(ownChange);
    await save(s,updated);
    assert.equal(await s.getByText("Pending",{exact:true}).count(),2);
    await sign(s);
    await button(a,"Sync review").click();
    await button(a,"Read latest revision").click();
    await button(a,"Keep my text").click();
    assert.equal(await a.locator("textarea").inputValue(),ownChange);
    assert.ok(await button(a,"Save encrypted draft").isEnabled());
    a.once("dialog",dialog=>dialog.accept());
    await button(a,"Cancel").click();
    await a.getByText(updated,{exact:true}).waitFor();
    await sign(a);
    await button(a,"Withdraw approval").click();
    await button(a,"Sign approval").waitFor();
    assert.equal(await button(a,"Review publication").count(),0);
    await sign(a);
    await button(a,"Review publication").click();
    await layout(a);
    await accessible(a);
    await screenshot(a,"disclosure-confirm-390");
    assert.deepEqual(await publicSummaries(),[]);
    await button(a,"Publish summary").click();
    await a.getByText(/Published on the program overview/).waitFor();
    const json = await publicSummaries();
    assert.equal(json.length,1);
    assert.deepEqual(Object.keys(json[0]).sort(),["date","text"]);
    assert.equal(json[0].text,updated);
    assert.deepEqual(signatures,[["writer",1],["owner",1],["owner",2],["writer",2],["writer",2]]);
    assert.deepEqual(actions,["draft","approve","approve","draft","approve","approve","withdraw","approve","publish"]);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(network.errors,[]);
  } finally {
    network.close();
    await browser?.close();
    if (server.exitCode===null && server.signalCode===null) {
      const closed = once(server,"exit");
      server.kill("SIGTERM");
      await closed;
    }
  }
});
