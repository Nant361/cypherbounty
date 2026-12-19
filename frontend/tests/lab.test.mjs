// Requires the public Lab registry entry (web:seed:lab). No wallet secrets or transactions.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readKey } from "openpgp";
import { makeKey } from "../src/lib/seal.ts";
import lab from "../../backend/packages/chain/deployments/bsc-lab.json" with {type:"json"};
import demo from "../../backend/packages/chain/deployments/bsc-testnet.json" with {type:"json"};
import web from "../../backend/packages/chain/deployments/bsc-web.json" with {type:"json"};
import { launch, origin, button, link, connect, injectWallet } from "./browser.mjs";
import { layout, accessible, screenshot, ready } from "./checks.mjs";

const base = "/programs/" + lab.vault;
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function open(t) {
  const context = await browser.newContext({ viewport:{width:1280,height:940}, reducedMotion:"reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.name));
  t.after(async () => { await context.close(); assert.deepEqual(errors,[]); });
  return page;
}

test("both live escrows have distinct public policy, activity and scoped navigation",async t=>{
  const page = await open(t);
  await page.goto(origin+"/programs");
  await ready(page);
  const project = page.locator(".program-item").filter({hasText:lab.policy.title});
  await project.waitFor();
  await page.locator("input[type=search]").fill(lab.policy.scope[0]);
  assert.equal(await project.getAttribute("href"),base);
  await project.click();
  await page.waitForURL(origin+base);
  await page.getByRole("heading",{name:lab.policy.title,exact:true}).waitFor();
  const nav = page.getByRole("navigation",{name:"Main"});
  await button(nav,"Researchers").click();
  assert.equal(await link(nav,"My reports").getAttribute("href"),base+"/reports");
  assert.equal(await link(nav,"Rewards").getAttribute("href"),base+"/rewards");
  await button(nav,"Projects").click();
  assert.equal(await link(nav,"Workspace").getAttribute("href"),base+"/workspace");
  assert.equal(await link(nav,"Create program").getAttribute("href"),"/programs/new");
  await page.keyboard.press("Escape");
  await button(page,"View scope").click();
  for(const item of lab.policy.scope)await page.locator(".tab-body").getByText(item,{exact:true}).waitFor();
  await button(page,"Rules").click();
  await page.locator(".tab-body").getByText(lab.policy.rules,{exact:true}).waitFor();
  await page.getByText(lab.policyHash,{exact:true}).waitFor();
  assert.equal(await link(page,"View deployment on BscScan").getAttribute("href"),
    "https://testnet.bscscan.com/tx/"+lab.transactions.deploy);
  await page.setViewportSize({width:320,height:800});
  await layout(page); await accessible(page);
  await page.setViewportSize({width:1280,height:900});
  await button(page,"Onchain activity").click();
  const events = page.locator(".tab-body .items a");
  await events.nth(3).waitFor();
  const links = await events.evaluateAll(items=>items.map(el=>el.href.split("/").pop()));
  for(const key of ["finalizeClaim","finalizeReserve","authorize","finalizeFund"]) {
    assert.ok(links.includes(lab.transactions[key]));
  }
  assert.ok(!links.includes(demo.transactions.finalizeClaim) && !links.includes(web.transactions.finalizeClaim));
  for(const theme of ["light","dark"]) {
    if(theme==="dark")await button(page,"Dark mode").click();
    for(const width of [1280,801,390,320]) {
      await page.setViewportSize({width,height:900});
      await layout(page);
      if(width===1280 || width===390) {
        await accessible(page);
        await screenshot(page,"activity-"+theme+"-"+width);
      }
    }
  }
  await button(page,"Overview").click();
  await link(page,"All programs").click();
  await project.waitFor();
});

test("the triager and sponsor can compare the full new key fingerprint before approval",async t=>{
  const pass = randomBytes(24).toString("hex");
  const { privateKey, publicKey } = await makeKey(pass);
  const fingerprint = (await readKey({armoredKey:publicKey})).getFingerprint();
  const reviewer = {wallet:lab.policy.triager,fingerprint,armor:publicKey};
  for(const wallet of [lab.policy.triager,lab.owner]) {
    const page = await open(t);
    const attempts = [];
    const triager = wallet===lab.policy.triager;
    let available = triager;
    await page.setViewportSize({width:320,height:780});
    await injectWallet(page,wallet,async method=>{attempts.push(method);throw Error("Signing disabled")});
    await page.route(origin+"/api/auth/session",r=>r.fulfill({json:{wallet}}));
    await page.route(origin+"/api"+base+"/reports?view=inbox",r=>r.fulfill({json:[]}));
    await page.route(origin+"/api"+base+"/keys",r=>r.fulfill({json:{
      own:triager ? reviewer : null,reviewer:available ? reviewer : null,
    }}));
    if(triager)await page.addInitScript(([key,value])=>localStorage.setItem(key,value),
      ["cipherbounty:pgp:"+lab.vault+":"+wallet,privateKey]);
    await connect(page,base+"/workspace");
    if(triager) {
      await page.locator('input[name="passphrase"]').fill(pass);
      await button(page,"Unlock key").click();
    } else {
      await button(page,"Check again").waitFor();
      available = true;
      await button(page,"Check again").click();
      await button(page,"Review key").click();
    }
    await page.getByText(fingerprint,{exact:true}).waitFor();
    await layout(page);await accessible(page);
    if(triager)await button(page,"Lock").click();
    else await page.keyboard.press("Escape");
    await page.getByText(fingerprint,{exact:true}).waitFor({state:"detached"});
    assert.deepEqual(attempts,[]);
  }
});

test("switching the same wallet between escrows never reuses the other award or pending receipt",async t=>{
  const page = await open(t);
  const attempts = [];
  const wallet = demo.accounts.recipient;
  await injectWallet(page,wallet,async method=>{attempts.push(method);throw Error("Signing disabled")});
  // Simulate the signed-in UI and one accepted report. Status and recipient still come from chain 97.
  await page.route(origin+"/api/auth/session",r=>r.fulfill({json:{wallet}}));
  await page.route(origin+"/api/reports?view=rewards",r=>r.fulfill({json:[]}));
  await page.route(origin+"/api"+base+"/reports?view=rewards",r=>r.fulfill({json:[{
    id:"12345678-1234-4333-8222-123456789abc",state:"Accepted",author:wallet,awardId:lab.awardId,
    paymentHash:lab.transactions.finalizeClaim,
  }]}));
  await connect(page,base+"/rewards");
  const selector = page.getByLabel("Program",{exact:true});
  const proof = page.getByRole("link",{name:/View payment on BscScan/});
  const check = async (vault,hashes) => {
    await proof.nth(hashes.length-1).waitFor();
    assert.equal(await selector.inputValue(),vault);
    assert.deepEqual(await proof.evaluateAll(items=>items.map(el=>el.href.split("/").pop())),hashes);
    await layout(page);
  };
  const labProof = [lab.transactions.finalizeClaim];
  await check(lab.vault,labProof);
  const key = "cb-tx:"+demo.vault+":"+wallet;
  await page.evaluate(([key,value])=>localStorage.setItem(key,value),[key,web.transactions.claim]);
  await page.reload();
  await check(lab.vault,labProof);
  assert.equal(await button(page,"Check receipt").count(),0);
  await selector.selectOption(demo.vault);
  await page.waitForURL(origin+"/rewards");
  await check(demo.vault,[web.transactions.finalizeClaim,demo.transactions.finalizeClaim]);
  await button(page,"Check receipt").waitFor();
  await page.setViewportSize({width:320,height:780});
  await selector.selectOption(lab.vault);
  await page.waitForURL(origin+base+"/rewards");
  await check(lab.vault,labProof);
  assert.equal(await button(page,"Check receipt").count(),0);
  await accessible(page);
  await link(page,"View program").click();
  await page.waitForURL(origin+base);
  await link(page,"All programs").click();
  await button(page,"My programs").click();
  await button(page,"Show all programs").waitFor();
  assert.equal(await page.locator(".program-item").filter({hasText:lab.policy.title}).count(),0);
  await button(page,"Show all programs").click();
  await page.locator(".program-item").filter({hasText:lab.policy.title}).waitFor();
  assert.deepEqual(attempts,[]);
});
