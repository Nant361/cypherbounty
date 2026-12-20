import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { privateKeyToAccount } from "viem/accounts";
import { getAddress, getContractAddress, hexToString, keccak256, toHex } from "viem";
import { policyHash } from "../../backend/shared/policy.ts";
import { publicationStatement } from "../../backend/shared/correspondence.ts";
import { testProgram, isolatedDatabase } from "./isolated.mjs";
import { launch, button, connect, injectWallet, signIn, link } from "./browser.mjs";
import { screenshot } from "./checks.mjs";
import { awardChain } from "./v2-chain.mjs";

const origin = "http://127.0.0.1:3099";
const title = "Synthetic label update";
const summary = "The test interface now reflects a confirmed payment.";
const recommendation = "Test the requested reservation against the confidential balance.";

// Scope aliases to a disposable copy. Production code never checks for test flags.
async function runApp(dir,rpc) {
  for (const part of ["src","public"]) await cp("frontend/"+part,dir+"/"+part,{recursive:true});
  const tsconfig = JSON.parse(await readFile("frontend/tsconfig.json","utf8"));
  for (const name of ["@zama-fhe/sdk","@zama-fhe/sdk/web","@zama-fhe/sdk/viem","@chain/src/history"]) {
    tsconfig.compilerOptions.paths[name] = ["../frontend/tests/v2-transport.mjs"];
  }
  await writeFile(dir+"/tsconfig.json",JSON.stringify(tsconfig));
  await cp("frontend/next.config.mjs",dir+"/next.config.mjs");
  return spawn(process.execPath,["node_modules/next/dist/bin/next","dev",dir,"--webpack","-H","127.0.0.1","-p","3099"],{
    env:{...process.env,NEXT_PUBLIC_CB_TEST_RPC:rpc,CIPHERBOUNTY_ORIGIN:origin,NEXT_TELEMETRY_DISABLED:"1"},
    stdio:["ignore","ignore","inherit"],
  });
}

test("one V2 browser award passes through private review, revision, claim, opt-in and joint disclosure",
  {timeout:180_000},async t=>{
  const db = await isolatedDatabase(t);
  const { storeVerifiedProgram } = await import("../../backend/server/programs.ts");
  const seed = randomBytes(32).toString("hex");
  const identity = role => privateKeyToAccount(keccak256(toHex(seed+role)));
  const sponsor = identity("sponsor"), triager = identity("triager"), author = identity("researcher");
  const policy = {version:2,title:"Integration fixture",triager:triager.address,cap:"100",settlement:86400,
    description:"Local synthetic receipt review.",rules:"Only use test reports.",scope:["Receipt"]};
  const project = testProgram({...policy,owner:sponsor.address,policyHash:policyHash(sponsor.address,policy),
    address:getContractAddress({from:sponsor.address,nonce:0n}),firstBlock:"1",deployHash:keccak256(toHex("test program"))});
  await storeVerifiedProgram(project);
  const path = "/programs/"+project.address;
  const api = origin+"/api"+path;
  const network = await awardChain(seed,project,author.address,origin);
  const dir = await mkdtemp("v2-test-");
  let app,browser,report;
  const consent = Promise.withResolvers();
  let signatures = 0;
  const attempts = [];
  const errors = network.errors;
  try {
    app = await runApp(dir,network.url);
    for (let i=0;i<100;i++) {
      assert.equal(app.exitCode,null,"Isolated Next app exited");
      const catalog = await fetch(origin+"/api/programs").then(r=>r.json()).catch(()=>[]);
      if (catalog.some(p=>p.address===project.address)) break;
      if (i===99) throw Error("Missing isolated program");
      await delay(150);
    }
    assert.equal((await fetch(api)).status,200,"Test app did not reach the local RPC");
    // Compile both routes before the dev server has any unlocked workspaces to reload.
    for (const route of ["/dashboard",path+"/triage"]) {
      assert.equal((await fetch(origin+route)).status,200);
    }
    browser = await launch();
    const logged = fn=>async(...args)=>{
      try { return await fn(...args); }
      catch (e) { errors.push(e.message); throw e; }
    };
    const pass = wallet => keccak256(toHex(seed + wallet.address));
    async function login(wallet) {
      const page = await browser.newPage();
      page.setDefaultTimeout(25_000);
      page.on("pageerror",err=>errors.push(err.name));
      page.on("request",req=>{
        if (req.method()!=="POST" || !req.url().startsWith(api+"/reports")) return;
        const body = req.postDataJSON();
        if (req.url()===api+"/reports") {
          report = {id:body.id,award:body.consent.awardId};
          attempts.push(report);
        }
        for (const text of [title,summary,recommendation]) {
          if (JSON.stringify(body).includes(text) && !(body.action==="publish" && text===summary)) {
            errors.push("Unexpected plaintext in a report request");
          }
        }
      });
      await page.route(/^https:\/\//,route=>route.abort());
      await page.exposeFunction("testProof",logged((method,request)=>network.proof(wallet.address,method,request)));
      await injectWallet(page,wallet.address,logged(async(method,params)=>{
        if (method==="eth_sendTransaction") return network.send(wallet.address,params[0]);
        if (method==="eth_signTypedData_v4") {
          signatures++;
          const data = JSON.parse(params[1]);
          assert.equal(wallet.address,author.address);
          assert.equal(getAddress(params[0]),author.address);
          assert.equal(data.primaryType,"AwardConsent");
          assert.equal(getAddress(data.message.recipient),author.address);
          assert.equal(getAddress(data.domain.verifyingContract),project.address);
          assert.equal(Number(data.domain.chainId),97);
          await consent.promise;
          return wallet.signTypedData(data);
        }
        assert.equal(method,"personal_sign");
        assert.equal(getAddress(params[1]),wallet.address);
        const message = hexToString(params[0]);
        if (message.startsWith("I approve public release")) {
          const {rows:[draft]} = await db.query("SELECT revision,digest FROM disclosures WHERE report_id=$1",[report.id]);
          assert.equal(message,publicationStatement(project,report.id,author.address,draft.revision,draft.digest));
        } else {
          assert.ok(message.startsWith(origin+" wants you to sign in") ||
            message.startsWith("Register my CipherBounty report encryption key.") ||
            message.startsWith("Approve this triager key for CipherBounty reports."));
        }
        return wallet.signMessage({message});
      }),97,origin);
      await connect(page,path+(wallet===author?"/submit":wallet===triager?"/triage":"/customer"),origin);
      await signIn(page);
      if(wallet===triager) await button(page,"Report inbox").click();
      if(wallet===sponsor) await button(page,"Funding").click();
      return page;
    }
    async function key(page,wallet,create=false) {
      await page.locator("[name=passphrase]").fill(pass(wallet));
      if (create) await page.locator("[name=confirm]").fill(pass(wallet));
      await button(page,create?"Create and sign key":"Unlock key").click();
      await button(page,"Save backup").waitFor();
    }
    const readiness = async () => {
      const state = await fetch(api).then(r=>r.json());
      assert.ok(!("reviewer" in state || "armor" in state || "fingerprint" in state));
      return [state.phase, state.keyRegistered, state.keyApproved];
    };
    assert.deepEqual(await readiness(), ["Open",false,false]);
    const reviewer = await login(triager);
    await key(reviewer,triager,true);
    assert.deepEqual(await readiness(), ["Open",true,false]);
    await reviewer.getByText("Waiting for customer",{exact:true}).waitFor({timeout:6000});
    const owner = await login(sponsor);
    await button(owner,"Review key").click();
    await button(owner,"Approve key").click();
    await owner.getByText(/Triager key approved/).waitFor();
    assert.deepEqual(await readiness(), ["Open",true,true]);
    await button(reviewer,"Refresh").click();
    await reviewer.getByText("No reports yet",{exact:true}).waitFor({timeout:6000});
    await button(reviewer,"Copy fingerprint").waitFor({state:"detached",timeout:6000});
    await button(owner,"Set up recommendation key").click();
    await key(owner,sponsor,true);

    const writer = await login(author);
    await writer.setViewportSize({width:390,height:844});
    await key(writer,author,true);
    const draftName = "cipherbounty:draft:97:" + project.address + ":" + author.address;
    await writer.locator("[name=title]").fill("Read-only local draft");
    await writer.locator("[name=evidence]").setInputFiles({name:"local.txt",mimeType:"text/plain",buffer:Buffer.from("Local note")});
    await writer.getByText(/Draft saved/).waitFor();
    for (const status of [{keyRegistered:false},{project:{...project,triager:author.address}},{phase:"Intake closed"}]) {
      await writer.route(api,async route=>{
        const response = await route.fetch();
        await route.fulfill({response,json:{...await response.json(),...status}});
      });
      await writer.goto(origin+path+"/reports");
      const recovery = status.project && writer.waitForResponse(api+"/keys?view=own");
      await link(writer,"Resume draft").click();
      await key(writer,author);
      if (recovery) {
        const registry = await (await recovery).json();
        assert.equal(registry.own.wallet,author.address);
        assert.equal(registry.reviewer,null);
        assert.equal(await button(writer,"Copy fingerprint").count(),0);
      }
      await writer.getByText(/Read-only draft/).waitFor();
      await writer.getByText(/Draft restored/).waitFor();
      assert.equal(await writer.locator("[name=title]").inputValue(),"Read-only local draft");
      assert.ok(!await writer.locator("[name=title]").isEditable());
      await button(writer,"Download local.txt").waitFor();
      assert.equal(await button(writer,"Encrypt & submit").count(),0);
      await writer.unroute(api);
    }
    await button(writer,"Discard draft").click();
    await button(writer.getByRole("dialog"),"Delete draft").click();
    await writer.waitForFunction(name=>localStorage.getItem(name)===null,draftName);
    assert.equal(attempts.length,0);
    await writer.reload();
    await key(writer,author);
    await writer.locator("[name=title]").fill(title);
    const evidence = writer.locator("[name=evidence]");
    await evidence.setInputFiles({name:"invalid.dat",mimeType:"application/octet-stream",buffer:Buffer.from("Sample")});
    await writer.getByText(/Check the file type/).waitFor();
    await button(writer,"Remove evidence").click();
    await writer.getByText(/Draft saved/).waitFor();
    assert.equal(await writer.locator("[name=title]").inputValue(),title);
    assert.equal(await evidence.evaluate(el=>el.files.length),0);
    await evidence.setInputFiles({name:"example.txt",mimeType:"text/plain",buffer:Buffer.from("Sample attached note.")});
    await writer.locator("textarea[name=description]").fill("The local sandbox label was delayed.");
    await button(writer,"Lock").click();
    await button(writer,"Unlock key").waitFor();
    assert.equal(await writer.locator("[name=title]").count(),0);
    assert.equal(await writer.evaluate(([name,title])=>{
      const saved = localStorage.getItem(name);
      return !!saved && !saved.includes(title) && !saved.includes("example.txt") && !saved.includes("Sample attached note.");
    },[draftName,title]),true);
    await key(writer,author);
    await writer.getByText(/Draft restored/).waitFor();
    assert.equal(await writer.locator("[name=title]").inputValue(),title);
    assert.equal(await writer.locator("textarea[name=description]").inputValue(),"The local sandbox label was delayed.");
    assert.equal(await evidence.evaluate(el=>el.files[0].text()),"Sample attached note.");
    await screenshot(writer,"draft-restored");
    await button(writer,"Discard draft").click();
    await button(writer.getByRole("dialog"),"Cancel").click();
    assert.equal(await writer.locator("[name=title]").inputValue(),title);
    // Expire only the test author's session in the isolated database.
    const expired = await db.query("UPDATE sessions SET expires_at=now() WHERE wallet=$1",[author.address]);
    assert.equal(expired.rowCount,1);
    await writer.reload();
    await button(writer.locator("main"),"Sign in").waitFor();
    assert.equal(await writer.locator("[name=title]").count(),0);
    await signIn(writer);
    await key(writer,author);
    await writer.getByText(/Draft restored/).waitFor();
    assert.equal(await evidence.evaluate(el=>el.files[0].name),"example.txt");
    await writer.locator("[name=scope]").selectOption("Receipt");
    await writer.locator("[name=severity]").selectOption("Low");
    await writer.locator("textarea[name=description]").fill("The local sandbox label was delayed.");
    await writer.locator("[name=expected]").fill("Display the latest status.");
    await writer.getByText(/Acceptance does not guarantee payment/).waitFor();
    // Lose the request first, then the response after a real 201. No retry may
    // issue another consent or invent a new identity, even across a reload.
    await writer.route(api+"/reports",route=>route.abort("connectionfailed"),{times:1});
    await writer.getByRole("checkbox").check();
    await button(writer,"Encrypt & submit").click();
    await writer.getByText("Confirm reward consent in wallet…",{exact:true}).waitFor();
    await button(writer,"Lock").click();
    assert.ok(await writer.locator("[name=title]").isVisible());
    consent.resolve();
    await writer.getByText(/No receipt found/).waitFor();
    assert.equal(attempts.length,1);
    assert.ok(!await writer.locator("[name=title]").isEditable());
    await button(writer,"Download example.txt").waitFor();
    assert.ok(!await evidence.isVisible());
    await writer.reload();
    await key(writer,author);
    await writer.getByText(/No receipt found/).waitFor();
    assert.ok(!await writer.locator("textarea[name=description]").isEditable());
    assert.ok(await writer.locator("[name=severity]").isDisabled());
    assert.equal(await button(writer,"Remove evidence").count(),0);
    await button(writer,"Download example.txt").waitFor();
    await writer.route(api+"/reports",async route=>{
      const response = await route.fetch();
      assert.equal(response.status(),201);
      await writer.route(api+"/reports?view=mine",probe=>probe.abort("connectionfailed"),{times:1});
      await route.abort("connectionfailed");
    },{times:1});
    await writer.getByRole("checkbox").check();
    await button(writer,"Retry submission").click();
    await button(writer,"Check submission").waitFor();
    assert.ok(await button(writer,"Retry submission").isDisabled());
    assert.ok(await button(writer,"Download example.txt").isEnabled());
    assert.equal(attempts.length,2);
    assert.deepEqual(attempts[0],attempts[1]);
    // Intake closes before the researcher recovers the receipt. Deleting
    // the confirmed local draft must not hide the successful delivery.
    await writer.route(api,async route=>{
      const response = await route.fetch();
      await route.fulfill({response,json:{...await response.json(),phase:"Intake closed"}});
    });
    await writer.reload();
    await writer.getByRole("heading",{name:"Saved draft"}).waitFor();
    await writer.locator("[name=passphrase]").fill(pass(author));
    await button(writer,"Unlock key").click();
    await writer.getByText("Report submitted",{exact:true}).waitFor();
    await writer.unroute(api);
    assert.equal(attempts.length,2);
    assert.equal(signatures,1);
    assert.equal((await db.query("SELECT count(*)::int AS count FROM reports")).rows[0].count,1);
    assert.equal(await writer.evaluate(name=>localStorage.getItem(name)===null,draftName),true);
    assert.equal(await link(writer,"View my reports").getAttribute("href"),path+"/reports#report-"+report.id);
    await screenshot(writer,"submission-receipt");
    const row = page => page.locator("button.item").filter({hasText:report.id.slice(0,8)});
    await button(reviewer,"Refresh").click();
    await row(reviewer).click();
    await reviewer.getByText(title,{exact:true}).waitFor();
    await button(reviewer,"Download example.txt").waitFor();
    await button(reviewer,"Start review").click();
    await button(reviewer,"Accept report").click();
    await reviewer.getByRole("dialog").getByText(title,{exact:true}).waitFor();
    await button(reviewer,"Confirm acceptance").click();
    await button(reviewer,"Recommend a reward").click();
    await reviewer.locator("[name=severity]").selectOption("Low");
    await reviewer.locator("[name=amount]").fill("70");
    await reviewer.locator("[name=note]").fill(recommendation);
    await button(reviewer,"Send recommendation").click();
    await button(reviewer,"Read note").waitFor();
    await button(reviewer,"Authorize reward").click();
    await reviewer.getByText("Reward status · Eligible",{exact:true}).waitFor();

    async function sponsorReview() {
      await button(owner,"Reviews").click();
      await key(owner,sponsor);
      await row(owner).click();
      await button(owner,"Read note").click();
      await owner.getByText(recommendation,{exact:true}).waitFor();
      assert.equal(await owner.getByText(title,{exact:true}).count(),0);
    }
    await button(owner,"Rewards").click();
    await sponsorReview();
    await button(owner,"Use suggested amount").click();
    await owner.locator('section[data-selected="true"]').getByText("Report "+report.id.slice(0,8)).waitFor();
    assert.equal(await owner.getByLabel("Reward amount",{exact:true}).inputValue(),"70");
    async function reserve(amount,result) {
      await owner.getByLabel("Reward amount",{exact:true}).fill(amount);
      const count = network.receipts.size;
      await button(owner,"Review reservation").click();
      const dialog = owner.getByRole("dialog");
      await dialog.getByText(author.address,{exact:true}).waitFor();
      await dialog.getByText(amount+" cUSDCMock",{exact:true}).waitFor();
      await dialog.getByText(new RegExp(report.id.slice(0,8))).waitFor();
      await button(dialog,"Cancel").click();
      assert.equal(network.receipts.size,count);
      assert.equal(await owner.getByLabel("Reward amount",{exact:true}).inputValue(),amount);
      await button(owner,"Review reservation").click();
      if(amount==="1")await screenshot(owner,"reserve-review",{fullPage:false});
      await button(owner,"Reserve reward").click();
      await button(owner,"Finalize reservation").click();
      await owner.getByText(result,{exact:true}).waitFor();
    }
    await reserve("70","Needs revision");
    await reserve("1","Reserved");
    await link(writer,"View my reports").click();
    await key(writer,author);
    await writer.getByText(title,{exact:true}).waitFor();
    assert.equal(await row(writer).getAttribute("aria-expanded"),"true");
    assert.equal(await link(writer,"Check rewards").getAttribute("href"),path+"/rewards#report-"+report.id);
    await link(writer,"Check rewards").click();
    await writer.locator('section[data-selected="true"]').getByText("Report "+report.id.slice(0,8)).waitFor();
    async function reveal(label) {
      const balance = writer.locator(".balance").filter({hasText:label});
      await button(balance,"Reveal "+label.toLowerCase()).click();
      await balance.getByText("1 cUSDCMock",{exact:true}).waitFor();
      await button(balance,"Hide "+label.toLowerCase()).click();
    }
    await reveal("Reserved reward");
    await button(writer,"Claim reward").click();
    await writer.getByText(/Step 2 of 2/).waitFor();
    await screenshot(writer,"finalize-claim");
    await button(writer,"Finalize claim").click();
    await reveal("Transferred reward");
    await button(writer,"Add to private reputation").click();
    await button(writer,"Include payout").click();
    await writer.getByText(/Included in your private earnings/).waitFor();
    await reveal("Private earnings");
    assert.deepEqual(network.reveals,["awardAmount","awardTransferred","reputation"]);

    assert.equal(network.receipts.size,8);
    const {rows} = await db.query(
      "SELECT r.id,r.award_id,p.tx_hash FROM reports r JOIN program_receipts p ON r.vault=p.vault AND r.award_id=p.paid_award WHERE r.id=$1",
      [report.id]);
    assert.deepEqual(rows,[{id:report.id,award_id:report.award,tx_hash:[...network.receipts.keys()][6]}]);
    await sponsorReview();
    await button(owner,"Mark remediated").click();
    await button(owner,"Confirm remediation").click();
    await button(owner,"Draft summary").waitFor();
    const sponsorSession = await owner.evaluateHandle(() => document);
    await writer.goto(origin+"/dashboard");
    const followUp = writer.getByRole("link",{name:/Verify fix for/});
    assert.equal(await followUp.getAttribute("href"),path+"/reports#report-"+report.id);
    await followUp.click();
    await key(writer,author);
    await writer.getByText(title,{exact:true}).waitFor();
    assert.equal(await row(writer).getAttribute("aria-expanded"),"true");
    await button(writer,"Confirm fix and close").click();
    await button(writer,"Close report").click();
    await writer.locator(".review-log").getByText("Closed",{exact:true}).waitFor();
    await button(writer,"Draft summary").click();
    await writer.locator("textarea").fill(summary);
    await button(writer,"Save encrypted draft").click();
    await button(writer,"Read encrypted draft").click();
    await button(writer,"Sign approval").click();
    await button(writer,"Withdraw approval").waitFor();
    const published = async ()=>(await fetch(api+"/disclosures")).json();
    assert.deepEqual(await published(),[]);
    assert.equal(await sponsorSession.evaluate(doc=>doc===document).catch(()=>false),true,
      "the sponsor page reloaded while the researcher closed their report");
    await sponsorSession.dispose();
    await button(owner,"Sync review").click();
    await button(owner,"Read encrypted draft").click();
    await owner.getByText(summary,{exact:true}).waitFor();
    await button(owner,"Sign approval").click();
    await button(owner,"Review publication").click();
    await button(owner,"Publish summary").click();
    await owner.getByText(/Published on the program overview/).waitFor();
    const publicData = await published();
    assert.equal(publicData.length,1);
    assert.deepEqual(Object.keys(publicData[0]).sort(),["date","text"]);
    assert.equal(publicData[0].text,summary);
    assert.deepEqual(errors,[]);
  } catch (error) {
    if (errors.length) t.diagnostic("Test adapter errors: "+errors.join(", "));
    throw error;
  } finally {
    await browser?.close();
    if (app && app.exitCode===null && app.signalCode===null) {
      const closed = once(app,"exit");
      app.kill("SIGTERM");
      await closed;
    }
    network.close();
    await rm(dir,{recursive:true,force:true});
  }
});
