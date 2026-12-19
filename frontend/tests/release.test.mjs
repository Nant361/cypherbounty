// Requires web:seed:release and web:index. Uses only public metadata and read-only chain calls.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import relay from "../../backend/packages/chain/deployments/bsc-release.json" with { type: "json" };
import { origin, launch, connect, injectWallet, link, button } from "./browser.mjs";
import { accessible, layout, screenshot } from "./checks.mjs";

const path = "/programs/" + relay.vault;
const endpoint = origin + "/api" + path;
const explorer = "https://testnet.bscscan.com/tx/";
const events = ["finalizeRefund","close","reputation","finalizeClaim","finalizeReserve",
  "authorize","accept","nominate","finalizeTopUp","finalizeFund"];
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function open(t, wallet) {
  const context = await browser.newContext({viewport:{width:1280,height:940},reducedMotion:"reduce"});
  const page = await context.newPage();
  page.setDefaultTimeout(22000);
  const errors = [];
  page.on("pageerror",error => errors.push(error.name));
  if (wallet) {
    await injectWallet(page,wallet,async method => {
      errors.push(method);
      throw new Error("No wallet operations allowed");
    });
    await page.route(origin+"/api/auth/session", route => route.fulfill({json:{wallet}}));
  }
  t.after(async () => { await context.close(); assert.deepEqual(errors,[]); });
  return page;
}

async function matrix(page, view) {
  for (const theme of ["light","dark"]) {
    if (theme==="dark") await button(page,"Dark mode").click();
    for (const width of [1487,1280,768,390,320]) {
      await page.setViewportSize({width,height:920});
      await layout(page);
      if (width===1280 || width===390 || width===320) await accessible(page);
      await screenshot(page,"release-"+view+"-"+theme+"-"+width);
    }
  }
  await button(page,"Light mode").click();
  await page.setViewportSize({width:1280,height:940});
}

test("V2 terms retain the original signer and activity follows the rotation through settlement",async t=>{
  const page = await open(t);
  await page.goto(origin+path);
  await page.getByRole("heading",{name:relay.policy.title,exact:true}).waitFor();
  await page.getByText("Settled",{exact:true}).waitFor();
  assert.ok(await button(page,"Intake closed").isDisabled());
  await page.getByText("5 minutes (demo)",{exact:true}).first().waitFor({state:"attached"});
  const contacts = await page.locator(".settings code").evaluateAll(els=>els.map(el=>el.title));
  assert.deepEqual(contacts,[relay.owner,relay.policy.triager,relay.replacement]);
  assert.equal(await link(page,"View deployment on BscScan").getAttribute("href"),explorer+relay.transactions.deploy);
  await matrix(page,"overview");
  await button(page,"Scope").click();
  for (const item of relay.policy.scope) await page.locator(".tab-body").getByText(item,{exact:true}).waitFor();
  await button(page,"Rules").click();
  await page.getByText(relay.policy.rules,{exact:true}).waitFor();
  await page.getByText(relay.policyHash,{exact:true}).waitFor();
  await button(page,"Onchain activity").click();
  const rows = page.locator(".tab-body .items a");
  await rows.nth(events.length-1).waitFor();
  assert.deepEqual(await rows.evaluateAll(items=>items.map(el=>el.href)),events.map(key=>explorer+relay.transactions[key]));
  assert.equal(await rows.getByText("Paid",{exact:true}).count(),1);
  assert.equal(await rows.getByText("Deposit",{exact:true}).count(),2);
  await matrix(page,"history");
  const activity = await page.request.get(endpoint+"/activity");
  assert.ok(activity.ok());
  for (const row of await activity.json()) {
    assert.deepEqual(Object.keys(row).sort(),["action","block","hash","logIndex","outcome"]);
  }
  assert.equal((await page.request.get(endpoint+"/activity?page=-1")).status(),400);
  assert.deepEqual(await (await page.request.get(endpoint+"/activity?page=1")).json(),[]);
});

test("public activity survives an unavailable program RPC while the private workspace stays locked",async t=>{
  const page = await open(t);
  let down = true;
  const privateRequests = [];
  page.on("request",req=>{ if (/\/(reports|keys)(\?|$)/.test(req.url()) && req.url().startsWith(endpoint)) privateRequests.push(req.method()); });
  await page.route(endpoint,route=>down ? route.fulfill({status:503,json:{error:"Unavailable"}}) : route.continue());
  await page.goto(origin+path);
  await button(page,"Retry").first().waitFor();
  assert.equal(await link(page,"Submit report").count(),0);
  await page.getByText("Last known triager",{exact:true}).waitFor();
  await button(page,"Onchain activity").click();
  await page.getByText("Refund",{exact:true}).waitFor();
  await layout(page);
  await screenshot(page,"release-public-outage");
  down = false;
  await button(page,"Retry").first().click();
  await page.getByText("Settled",{exact:true}).waitFor();
  await page.getByText("Refund",{exact:true}).waitFor();
  down = true;
  await page.goto(origin+path+"/workspace");
  await page.getByText(/Could not confirm the current triager/).waitFor();
  assert.equal(await button(page,"Sign in").count(),0);
  assert.deepEqual(privateRequests,[]);
});

test("a paid award with opt-in shows its receipt and cannot be claimed or counted twice",async t=>{
  const page = await open(t,relay.recipient);
  // Only the private report mapping is synthetic. The award and opt-in are read from the escrow.
  await page.route(endpoint+"/reports?view=rewards",route=>route.fulfill({json:[{
    id:"12345678-1234-4333-8222-123456789abc",state:"Closed",author:relay.recipient,
    awardId:relay.awardId,paymentHash:relay.transactions.finalizeClaim,
  }]}));
  await connect(page,path+"/rewards");
  await page.getByText("Included in your private earnings for this program.").waitFor();
  assert.equal(await link(page,"View payment on BscScan").getAttribute("href"),explorer+relay.transactions.finalizeClaim);
  assert.equal(await page.getByRole("button",{name:/Claim (remaining )?reward|Add to private reputation/}).count(),0);
  await page.getByText("Private earnings",{exact:true}).waitFor();
  await page.setViewportSize({width:320,height:900});
  await layout(page);
  await accessible(page);
});

test("settlement stops repeat funding and refunds but keeps review access separate",async t=>{
  const page = await open(t,relay.owner);
  await page.route(endpoint+"/keys",route=>route.fulfill({json:{own:null,reviewer:null}}));
  await connect(page,path+"/workspace");
  await page.getByText("Deposits closed",{exact:true}).waitFor();
  for (const label of ["Authorize","Review deposit","Revoke","Prepare test tokens"]) {
    assert.equal(await button(page,label).count(),0);
  }
  await button(page,"Settings").click();
  await page.getByText("Settled",{exact:true}).first().waitFor();
  for (const label of ["Review closure","Review refund"]) {
    assert.equal(await button(page,label).count(),0);
  }
  await page.getByText(/Version 2 of the assignment is active/).waitFor();
  assert.ok(await button(page,"Review nomination").isDisabled());
  await page.setViewportSize({width:390,height:840});
  await layout(page);
  await accessible(page);
});
