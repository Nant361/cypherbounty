import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { readFileSync } from "node:fs";
import { decodeFunctionData, encodeFunctionResult, isAddressEqual, parseAbi, zeroHash } from "viem";
import { programEscrowAbi } from "../../backend/packages/chain/src/abi.ts";
import { launch, origin, button, connect, injectWallet, link } from "./browser.mjs";
import { ready, layout, accessible, screenshot } from "./checks.mjs";
import { reportsFixture } from "./report-fixture.mjs";
import { sandbox } from "../../backend/shared/program.ts";

const deployed = JSON.parse(readFileSync("backend/packages/chain/deployments/bsc-testnet.json","utf8"));
const web = JSON.parse(readFileSync("backend/packages/chain/deployments/bsc-web.json","utf8"));
const sponsor = deployed.accounts.sponsor;
const tokenAbi = parseAbi([
  "function isOperator(address holder,address spender) view returns (bool)",
  "function setOperator(address spender,uint48 until)",
  "function confidentialBalanceOf(address holder) view returns (bytes32)",
]);
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function session(t, options = {}) {
  const context = await browser.newContext({ viewport:{width:390,height:844}, reducedMotion:"reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(24000);
  t.after(() => context.close());
  const attempts = [];
  const blocked = [];
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  t.after(() => {
    assert.deepEqual(errors, []);
    assert.deepEqual(blocked, []);
  });
  const wallet = options.wallet || sponsor;
  // No wallet secret, signed transactions or broadcast endpoint are available to this test.
  await injectWallet(page, wallet, async (method, params) => {
    if (method === "eth_sendTransaction") {
      const tx = params[0];
      assert.ok(isAddressEqual(wallet, tx.from));
      assert.equal(BigInt(tx.value ?? 0),0n);
      const abi = isAddressEqual(tx.to, deployed.token) ? tokenAbi : programEscrowAbi;
      assert.ok(isAddressEqual(tx.to, deployed.token) || isAddressEqual(tx.to, deployed.vault));
      attempts.push(decodeFunctionData({abi, data:tx.data}));
      throw new Error("User rejected simulated transaction");
    }
    if (method === "eth_signTypedData_v4" && options.signConsent) return options.signConsent(params);
    if (method === "personal_sign") throw new Error("User rejected sign-in");
    blocked.push(method);
    throw new Error("Unsupported signing method");
  });
  const state = {
    phase:"Open",block:"100",cap:"100",settlement:172800,refundAfter:0,
    pending:null,timestamp: Math.floor(Date.now()/1000),...options.program,
  };
  const role = options.path ? "researcher" : wallet === sandbox.triager ? "triager" : "customer";
  await page.route(origin+"/api/auth/session", route => route.fulfill({json:options.signedOut ? {wallet:null} : {wallet,role}}));
  await page.route(origin+"/api/program",route => route.fulfill({json:state}));
  await page.route(origin+"/api/reports?*",route => route.fulfill({json:[]}));
  if (options.localReads) {
    await page.route(origin+"/api/programs",route=>route.fulfill({json:[]}));
    await page.route(/^https?:\/\//,route=>{
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.fallback();
      blocked.push(url.hostname);
      return route.abort();
    });
  }
  await options.routes?.(page);
  await page.route(/^https:\/\/bsc-testnet-(?:dataseed\.bnbchain\.org|rpc\.publicnode\.com)\/?$/, async route => {
    const req = route.request();
    if (req.method() !== "POST") return options.localReads ? route.abort() : route.continue();
    const call = req.postDataJSON();
    const reply = result => route.fulfill({json:{id:call.id,jsonrpc:"2.0",result},headers:{"access-control-allow-origin":"*"}});
    if (call.method === "eth_estimateGas") return reply("0x70000");
    if (call.method === "eth_call" && options.awardStatus !== undefined &&
        call.params[0].data.startsWith("0x82ad56cb")) {
      const abi = parseAbi(["function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] results)"]);
      const {args:[calls]} = decodeFunctionData({abi,data:call.params[0].data});
      const results = calls.map(item => {
        assert.ok(isAddressEqual(item.target,deployed.vault));
        const {functionName,args} = decodeFunctionData({abi:programEscrowAbi,data:item.callData});
        const demo = wallet === sponsor && [deployed.awardId, web.awardId].includes(args[0]);
        const record = options.records.find(row => row.awardId === args[0]);
        if (!demo) assert.ok(record);
        assert.ok(["statusOf","recipientOf"].includes(functionName));
        const result = functionName === "statusOf" ? (demo ? 6 : options.awardStatus) :
          (demo ? deployed.accounts.recipient : record.author);
        return {success:true,returnData:encodeFunctionResult({abi:programEscrowAbi,functionName,result})};
      });
      return reply(encodeFunctionResult({abi,functionName:"aggregate3",result:results}));
    }
    if (call.method === "eth_call" && isAddressEqual(call.params[0].to, deployed.token)) {
      const { functionName } = decodeFunctionData({abi:tokenAbi, data:call.params[0].data});
      const result = functionName === "isOperator" ? Boolean(options.operator) : zeroHash;
      return reply(encodeFunctionResult({abi:tokenAbi,functionName,result}));
    }
    if (options.localReads) {
      if (call.method === "eth_chainId") return reply("0x61");
      if (call.method === "eth_blockNumber") return reply("0x64");
      if (call.method === "eth_call" && isAddressEqual(call.params[0].to, deployed.vault)) {
        const {functionName} = decodeFunctionData({abi:programEscrowAbi,data:call.params[0].data});
        if (functionName === "pendingId") {
          options.localReads.push(functionName);
          return reply(zeroHash);
        }
        if (["awardTransferred","awardAmount","available"].includes(functionName)) return reply(zeroHash);
      }
      blocked.push(call.method);
      return route.abort();
    }
    if (!["eth_blockNumber","eth_getCode","eth_getBlockByNumber","eth_chainId","eth_call",
      "eth_getTransactionReceipt","eth_getTransactionByHash"].includes(call.method)) {
      blocked.push(call.method);
      return route.abort();
    }
    return route.continue();
  });
  await connect(page,options.path || "/workspace",origin,wallet === sandbox.triager ? "Triager" : undefined);
  return {page, attempts};
}

async function declined(page) {
  await page.locator("main .tx").filter({hasText:/declined the request/}).waitFor({timeout:45000});
}

test("sponsor can inspect closure and operator changes without signing", async t => {
  const {page,attempts} = await session(t);
  await button(page,"Authorize").waitFor();
  await layout(page);
  await accessible(page);
  const input = page.getByLabel("Amount",{exact:true});
  await input.fill("0.0000001");
  await page.getByText(/Enter a positive amount/).waitFor();
  await input.fill("1.25");
  assert.ok(await button(page,"Review deposit").isDisabled());
  await button(page,"Authorize").click();
  await declined(page);
  assert.equal(attempts[0].functionName, "setOperator");
  assert.ok(isAddressEqual(attempts[0].args[0],deployed.vault));
  assert.ok(Number(attempts[0].args[1]) > Date.now()/1000);
  await button(page,"Settings").click();
  await button(page,"Review closure").click();
  await layout(page);
  await button(page,"Cancel").click();
  assert.equal(attempts.length,1);
  await button(page,"Review closure").click();
  await button(page,"Close intake").click();
  await declined(page);
  assert.equal(attempts[1].functionName, "closeIntake");
});

test("deposit confirmation, encrypted funding request and operator revocation use the correct contracts", async t => {
  const {page,attempts} = await session(t,{operator:true});
  await button(page,"Revoke").waitFor();
  await page.getByLabel("Amount",{exact:true}).fill("1.25");
  await button(page,"Review deposit").click();
  await page.getByText(/Deposit 1.25 cUSDCMock/).waitFor();
  await screenshot(page,"deposit-review");
  await page.keyboard.press("Escape");
  assert.equal(attempts.length,0);
  await button(page,"Review deposit").click();
  await button(page,"Deposit funds").click();
  await declined(page);
  assert.equal(attempts[0].functionName, "fund");
  assert.notEqual(attempts[0].args[0],zeroHash);
  assert.ok(attempts[0].args[1].length > 2);
  await button(page,"Revoke").click();
  await declined(page);
  assert.equal(attempts[1].functionName, "setOperator");
  assert.equal(Number(attempts[1].args[1]),0);
});

test("a sponsor can revoke the operator while deposit finalization is pending", async t => {
  const {page,attempts}=await session(t,{operator:true,
    program:{pending:{operation:"Deposit",id:"1",award:zeroHash}}});
  await button(page,"Finalize deposit").waitFor();
  await button(page,"Revoke").click();
  await declined(page);
  assert.equal(attempts.length,1);
  assert.equal(attempts[0].functionName,"setOperator");
  assert.ok(isAddressEqual(attempts[0].args[0],deployed.vault));
  assert.equal(Number(attempts[0].args[1]),0);
});

test("a pending reservation checks only the public result, survives reload and offers a read-only retry", async t => {
  const mock = await reportsFixture(false,["Accepted"]);
  const localReads = [];
  const pending = {operation:"Reservation",id:"17",award:mock.records[0].awardId};
  const {page,attempts} = await session(t,{...mock,wallet:sponsor,localReads,awardStatus:2,
    program:{pending}});
  const retry = button(page,"Check proof again");
  await retry.waitFor();
  assert.ok(localReads.length > 0);
  assert.ok(await button(page,"Finalize reservation").isDisabled());
  await button(page.locator("main"),"Rewards").click();
  const progress = page.locator("section.panel").filter({hasText:"Report " + mock.records[0].id.slice(0,8)})
    .getByRole("list",{name:"Payment progress"});
  await progress.locator('[aria-current="step"]').filter({hasText:"Confirm reserve"}).waitFor();
  await link(page,"View pending operation").click();
  assert.equal(new URL(page.url()).hash,"#pending-operation");
  const key = "cb-observed:"+deployed.vault+":"+sponsor;
  const first = await page.evaluate(key => sessionStorage.getItem(key),key);
  assert.match(first,/^17:\d{13}$/);
  await layout(page);
  await page.reload();
  await progress.waitFor();
  await retry.waitFor();
  assert.equal(await page.evaluate(key => sessionStorage.getItem(key),key),first);
  const before = localReads.length;
  await retry.focus();
  const checked = page.waitForResponse(() => localReads.length > before, {timeout:8000});
  await page.keyboard.press("Enter");
  await checked;
  await retry.waitFor();
  assert.ok(localReads.length > before);
  assert.deepEqual(attempts,[]);
  await button(page,"Dark mode").click();
  await layout(page);
  await accessible(page);
  await screenshot(page,"pending-reservation");
});

test("reward progress distinguishes eligibility, revision, the reservation cutoff and a funded claim", async t => {
  const mock = await reportsFixture(false,["Accepted"]);
  const options = {...mock,path:"/rewards",localReads:[],awardStatus:0};
  mock.records[0].consentDeadline = mock.records[0].consent.deadline;
  delete mock.records[0].consent;
  const {page,attempts} = await session(t,options);
  const progress = page.getByRole("list",{name:"Payment progress"});
  assert.equal(await link(page,"Renew consent in My reports").getAttribute("href"),"/reports#report-"+mock.records[0].id);
  options.awardStatus = 1;
  await button(page,"Refresh").click();
  await page.getByText(/Eligibility does not guarantee payment/).waitFor({timeout:5000});
  assert.equal(await link(page,"Renew consent in My reports").count(),0);
  assert.equal(await progress.locator('[data-done="true"]').count(),1);
  await layout(page);
  await accessible(page);
  options.awardStatus = 3;
  await page.reload();
  await page.getByText(/customer can revise the amount/).waitFor();
  await page.route(origin+"/api/program",route=>route.fulfill({json:{
    phase:"Intake closed",pending:null,timestamp:200,refundAfter:200,
  }}));
  await page.reload();
  await page.getByText(/reservation window has ended/).waitFor();
  assert.equal(await progress.locator('[aria-current="step"]').count(),0);
  options.awardStatus = 4;
  await page.reload();
  await button(page,"Claim reward").waitFor();
  await page.getByText(/Your reward is set aside/).waitFor();
  assert.equal(await progress.locator('[data-done="true"]').count(),3);
  await page.setViewportSize({width:1280,height:900});
  await layout(page);
  await accessible(page);
  await screenshot(page,"reward-reserved");
  options.awardStatus = 6;
  await page.reload();
  await page.getByText(/confirmed the full transfer/).waitFor();
  assert.equal(await progress.locator('[data-done="true"]').count(),5);
  assert.equal(await button(page,"Claim reward").count(),0);
  assert.deepEqual(attempts,[]);
});

test("sponsor review selects only the matching reward and previews its exact recipient",async t=>{
  const mock = await reportsFixture(false,["Accepted","Accepted"]);
  const selected = mock.records[1];
  selected.author = deployed.accounts.recipient;
  const {page,attempts} = await session(t,{...mock,wallet:sponsor,localReads:[],awardStatus:1});
  await button(page,"Reviews").click();
  await mock.restore(page);
  await page.locator(".reports .item").nth(1).click();
  await button(page,"Review reward").click();
  const selectedPanel = page.locator('section[data-selected="true"]');
  await selectedPanel.getByText("Report "+selected.id.slice(0,8)).waitFor();
  assert.equal(await page.getByLabel("Reward amount",{exact:true}).count(),1);
  await page.getByLabel("Reward amount",{exact:true}).fill("2.75");
  await button(page,"Reveal available balance").click();
  await button(page,"Hide available balance").waitFor();
  assert.equal(await page.getByLabel("Reward amount",{exact:true}).inputValue(),"2.75");
  await button(page,"Hide available balance").click();
  await button(page,"Funding").click();
  await button(page,"Rewards").click();
  await selectedPanel.getByText("Report "+selected.id.slice(0,8)).waitFor();
  assert.equal(await page.getByLabel("Reward amount",{exact:true}).inputValue(),"2.75");
  assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes("2.75")),false);
  await button(page,"Review reservation").click();
  const modal = page.getByRole("dialog");
  await modal.getByText(selected.author,{exact:true}).waitFor();
  await modal.getByText("2.75 cUSDCMock",{exact:true}).waitFor();
  await modal.getByText(new RegExp(selected.id.slice(0,8))).waitFor();
  await accessible(page);
  await page.keyboard.press("Escape");
  await button(page,"Show all rewards").click();
  await page.getByLabel("Reward amount",{exact:true}).nth(1).waitFor();
  assert.equal(await page.getByLabel("Reward amount",{exact:true}).first().inputValue(),"");
  assert.equal(await page.getByLabel("Reward amount",{exact:true}).nth(1).inputValue(),"2.75");
  await button(page,"Reviews").click();
  await mock.unlock(page);
  await button(page,"Lock").click();
  await button(page,"Unlock key").waitFor();
  await button(page,"Rewards").click();
  assert.equal(await page.getByLabel("Reward amount",{exact:true}).nth(1).inputValue(),"");
  assert.deepEqual(attempts,[]);
});

test("a researcher can leave a linked reward and reload the unfiltered list",async t=>{
  const mock = await reportsFixture(false,["Accepted","Accepted"]);
  const target = mock.records[1];
  const {page,attempts} = await session(t,{...mock,localReads:[],awardStatus:4,path:"/rewards#report-"+target.id});
  await page.locator('section[data-selected="true"]').getByText("Report "+target.id.slice(0,8)).waitFor();
  assert.equal(await button(page,"Claim reward").count(),1);
  await button(page,"Show all rewards").click();
  await button(page,"Claim reward").nth(1).waitFor();
  assert.equal(new URL(page.url()).hash,"");
  await page.reload();
  await button(page,"Claim reward").nth(1).waitFor();
  assert.equal(await button(page,"Show all rewards").count(),0);
  assert.deepEqual(attempts,[]);
});

test("a sponsor deposit explains why a reserved claim must wait, refresh unlocks it",async t=>{
  const mock = await reportsFixture(false,["Accepted"]);
  const pending = {operation:"Deposit",id:"17",award:zeroHash};
  const {page,attempts} = await session(t,{...mock,path:"/rewards",localReads:[],awardStatus:4,program:{pending}});
  await page.getByText(/Waiting for a pending deposit/).waitFor();
  await page.getByText(/Finalizing for them is optional/).waitFor();
  assert.ok(await button(page,"Claim reward").isDisabled());
  await screenshot(page,"claim-blocked");
  await page.route(origin+"/api/program",route=>route.fulfill({json:{
    phase:"Open",pending:null,timestamp:Math.floor(Date.now()/1000),refundAfter:0,
  }}));
  await button(page,"Refresh").click();
  await page.getByText(/Step 1 of 2/).waitFor({timeout:5000});
  assert.ok(await button(page,"Claim reward").isEnabled());
  assert.deepEqual(attempts,[]);
});

test("reward renewal targets only the matching report after unlock and flags the other handoff",async t=>{
  const mock = await reportsFixture(false,["In review","Accepted"]);
  mock.records[0].needsHandoff = true;
  mock.records[0].consent.deadline += 86400;
  const selected=mock.records[1];
  selected.consentDeadline=selected.consent.deadline;
  const {page,attempts}=await session(t,{...mock,path:"/rewards",localReads:[],awardStatus:0});
  await link(page,"Renew consent in My reports").click();
  await mock.restore(page);
  await page.getByText("Test label 1",{exact:true}).waitFor();
  const rows = page.locator(".reports .item");
  assert.equal(await rows.nth(0).getAttribute("aria-expanded"),"false");
  assert.equal(await rows.nth(1).getAttribute("aria-expanded"),"true");
  await rows.nth(1).and(page.locator(":focus")).waitFor();
  await rows.first().getByText("Needs action · New triager").waitFor();
  await rows.last().getByText("Needs action · Renew consent").waitFor();
  await button(page,"Renew expired consent").waitFor();
  await accessible(page);
  await screenshot(page,"renewal-target");
  assert.deepEqual(attempts,[]);
});

test("empty reports respects the wallet role and intake status",async t=>{
  for(const [wallet,phase,action] of [[sponsor,"Open","Use a researcher wallet"],
    [deployed.accounts.recipient,"Settled","Settled"],[deployed.accounts.recipient,"Open","Waiting for triager"]]){
    const {page,attempts}=await session(t,{wallet,path:"/reports",program:{phase,keyRegistered:false},localReads:[]});
    await page.locator("main").getByText(action,{exact:true}).waitFor();
    if (wallet === sponsor) {
      assert.equal(await link(page,"Open customer dashboard").count(),0);
      assert.equal(await link(page.locator("main"),"Explore bounties").getAttribute("href"),"/programs");
    }
    assert.equal(await link(page,"Submit report").count(),0);
    assert.equal(await page.locator("[name=passphrase]").count(),0);
    assert.deepEqual(attempts,[]);
  }
});

test("reward progress resumes each unsaved activity link without a new wallet call", async t => {
  const {page,attempts} = await session(t,{localReads:[]});
  const key = "cb-tx:"+deployed.vault+":"+sponsor+":history";
  const hashes = [web.transactions.finalizeOverBudget,web.transactions.finalizeReserve];
  const saved = [];
  await page.route(origin+"/api/receipts",route=>{
    const {hash} = route.request().postDataJSON();
    saved.push(hash);
    if (saved.length===1) return route.fulfill({status:422,json:{error:"First link unavailable"}});
    return route.fulfill({json:{hash}});
  });
  await button(page,"Settings").waitFor();
  await page.evaluate(([key,hashes])=>localStorage.setItem(key,hashes.join(":")),[key,hashes]);
  await page.reload();
  await page.getByText(/2 links are waiting/).waitFor();
  await layout(page);
  await button(page,"Retry saving link").click();
  await page.getByText(/Could not save/).waitFor();
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),[hashes[1],hashes[0]].join(":"));
  await button(page,"Retry saving link").click();
  await page.getByText(/2 links are waiting/).waitFor({state:"detached"});
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),hashes[0]);
  await page.reload();
  await button(page,"Retry saving link").click();
  await button(page,"Retry saving link").waitFor({state:"detached"});
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),null);
  assert.deepEqual(saved,[...hashes,hashes[0]]);
  assert.deepEqual(attempts,[]);
});

test("refund is locked before settlement and requires explicit confirmation afterwards", async t => {
  const waiting = await session(t,{program:{phase:"Intake closed", refundAfter:200, timestamp:199}});
  await button(waiting.page,"Settings").click();
  await waiting.page.getByText(/Time left to reserve|Waiting for the chain to confirm/).waitFor();
  assert.match(await waiting.page.getByText(/Reservation deadline/).innerText(),/UTC|GMT|WIB|[A-Z]{3,4}\./);
  assert.ok(await button(waiting.page,"Review refund").isDisabled());
  const {page,attempts}=await session(t,{program:{phase:"Intake closed", refundAfter:200, timestamp:200}});
  await button(page,"Settings").click();
  await button(page,"Review refund").click();
  await button(page,"Refund available").click();
  await declined(page);
  assert.equal(attempts[0].functionName,"refundAvailable");
});

test("pending receipt can be checked after a reload and confirmed without sending again",async t => {
  const {page,attempts}=await session(t);
  const saved=[];
  await page.route(origin+"/api/receipts",route=>{
    saved.push(route.request().postDataJSON());
    return saved.length===1 ? route.fulfill({status:503,json:{error:"Store unavailable"}}) :
      route.fulfill({json:{hash:web.transactions.finalizeOverBudget}});
  });
  await button(page,"Settings").waitFor();
  const key = "cb-tx:" + deployed.vault + ":" + sponsor;
  await page.evaluate(([key,hash])=>localStorage.setItem(key,hash),[key,web.transactions.finalizeOverBudget+":4"]);
  await page.reload();
  await button(page,"Check receipt").click();
  await page.getByText(/Reservation declined/).waitFor();
  await button(page,"Retry saving link").waitFor();
  await page.reload();
  await button(page,"Retry saving link").click();
  await button(page,"Retry saving link").waitFor({state:"detached"});
  assert.deepEqual(saved,[{hash:web.transactions.finalizeOverBudget},{hash:web.transactions.finalizeOverBudget}]);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),null);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),key+":history"),null);
  assert.equal(attempts.length,0);
});

test("declined sign-in leaves private pages locked",async t => {
  const {page,attempts} = await session(t,{signedOut:true,path:"/reports"});
  await button(page.locator("main"),"Sign in").click();
  await page.locator("main [role=alert]").filter({hasText:/declined/}).waitFor();
  assert.equal(await page.getByText("Encrypted reports").count(),0);
  assert.equal(attempts.length,0);
});

test("triager reviews synthetic duplicates and rejected reports without an award",async t => {
  const mock = await reportsFixture(true,["In review","In review"]);
  const {page, attempts} = await session(t,mock);
  await mock.restore(page);
  for(const [index, label, state] of [[0,"Mark duplicate","Duplicate"],[1,"Reject","Rejected"]]) {
    const row=page.locator(".reports .item").nth(index);
    await row.click();
    await page.getByText("Test label "+index).waitFor();
    await layout(page);
    await accessible(page);
    await button(page,label).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Test label "+index).waitFor();
    assert.ok(await button(dialog,"Cancel").evaluate(el=>el.matches(":focus")));
    if (index===0) await page.keyboard.press("Escape");
    else await button(dialog,"Cancel").click();
    assert.equal(mock.decisions.length,index);
    await button(page,label).click();
    if (index===1) {
      await accessible(page);
      await screenshot(page,"triage-reject",{fullPage:false});
    }
    await button(dialog,index===0?"Confirm duplicate":"Confirm rejection").click();
    await row.getByText(state,{exact:true}).waitFor();
    await row.click();
  }
  assert.deepEqual(mock.decisions,["Duplicate","Rejected"]);
  assert.equal(attempts.length,0);
});

test("the author can renew expired consent on the same report",async t => {
  const mock = await reportsFixture(false,["Submitted"]);
  const {page, attempts} = await session(t,{...mock,path:"/reports",localReads:[]});
  await mock.restore(page);
  await page.locator(".reports .item").click();
  await page.getByText(/For 30 days, the triager/).waitFor();
  await page.getByText(/Acceptance does not guarantee payment/).waitFor();
  await page.getByText(/up to 100 cUSDCMock and has 2 days/).waitFor();
  await button(page,"Renew expired consent").click();
  await button(page,"Renew expired consent").waitFor({state:"detached"});
  assert.deepEqual(mock.signed,[mock.records[0].awardId]);
  assert.ok(mock.records[0].consent.deadline>Date.now()/1000);
  assert.equal(attempts.length,0);
});

test("accepted reports awaiting authorization can renew consent before settlement",async t => {
  const mock = await reportsFixture(false,["Accepted"]);
  const {page, attempts} = await session(t,{...mock,path:"/reports",awardStatus:0,
    program:{phase:"Intake closed",refundAfter:200,timestamp:199}});
  await mock.restore(page);
  await page.locator(".reports .item").click();
  await button(page,"Renew expired consent").click();
  await button(page,"Renew expired consent").waitFor({state:"detached"});
  assert.deepEqual(mock.signed,[mock.records[0].awardId]);
  assert.equal(attempts.length,0);
});

test("expired consent for a paid report does not prompt another signature",async t => {
  const mock = await reportsFixture(false,["Accepted"]);
  const {page, attempts} = await session(t,{...mock,path:"/reports",awardStatus:6});
  await mock.restore(page);
  await page.locator(".reports .item").click();
  await page.getByText("Reward status · Paid").waitFor();
  assert.equal(await button(page,"Renew expired consent").count(),0);
  assert.deepEqual(mock.signed,[]);
  assert.equal(attempts.length,0);
  await layout(page);
});

test("expired consent stays closed at the settlement deadline",async t => {
  const mock = await reportsFixture(false,["In review"]);
  const {page, attempts} = await session(t,{...mock,path:"/reports",
    program:{phase:"Intake closed",refundAfter:200,timestamp:200}});
  await mock.restore(page);
  await page.locator(".reports .item").click();
  await page.getByText("The review window has ended.").waitFor();
  assert.equal(await button(page,"Renew expired consent").count(),0);
  assert.deepEqual(mock.signed,[]);
  assert.equal(attempts.length,0);
});

test("a failed program query offers retry, closed intake protects the form",async t => {
  const context = await browser.newContext();
  t.after(()=>context.close());
  const page = await context.newPage();
  let failed = true;
  await page.route(origin+"/api/program",route=>failed ?
    route.fulfill({status:503,json:{error:"Service unavailable."}}) :
    route.fulfill({json:{phase:"Intake closed",pending:null}}));
  await page.goto(origin+"/submit");
  await ready(page);
  await button(page,"Retry").waitFor();
  await screenshot(page,"retry");
  failed = false;
  await button(page,"Retry").click();
  await page.getByText("Intake closed",{exact:true}).waitFor();
  assert.equal(await page.locator("form").count(),0);
  await link(page,"Back to program").click();
  await page.locator("#program").waitFor();
});

test("acceptance rechecks the block when a dialog crosses the reservation deadline",async t=>{
  const mock = await reportsFixture(true,["In review"]);
  const {page,attempts} = await session(t,{...mock,localReads:[],awardStatus:0,
    program:{phase:"Intake closed",timestamp:199,refundAfter:200}});
  await mock.restore(page);
  await page.locator(".reports .item").click();
  await button(page,"Accept report").click();
  await page.route(origin+"/api/program",route=>route.fulfill({json:{
    phase:"Intake closed",timestamp:200,refundAfter:200,pending:null,cap:"100",settlement:300,
  }}));
  await button(page,"Confirm acceptance").click();
  await page.getByText(/reservation window changed or could not be verified/).waitFor();
  assert.deepEqual(mock.decisions,[]);
  await button(page,"Accept without reward").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/No reward can be authorized/).waitFor();
  await accessible(page);
  await screenshot(page,"accept-cutoff-390",{fullPage:false});
  const request = page.waitForRequest(r=>r.url().endsWith("/decision"));
  await button(dialog,"Confirm without reward").click();
  assert.equal((await request).postDataJSON().withoutReward,true);
  await page.getByText(/No funds were reserved for this report/).waitFor();
  assert.equal(await button(page,"Authorize reward").count(),0);
  assert.equal(await button(page,"Recommend a reward").count(),0);
  assert.deepEqual(attempts,[]);
});

test("closure shows outstanding reservations and a path to the right rewards",async t=>{
  const mock = await reportsFixture(false,["Accepted","Accepted"]);
  const {page,attempts} = await session(t,{...mock,wallet:sponsor,localReads:[],awardStatus:1,program:{settlement:300}});
  await button(page,"Settings").click();
  await button(page,"Review closure").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(sandbox.title).waitFor();
  await dialog.getByText(/5 minutes/).waitFor();
  await dialog.getByText(/2 accepted reports without a confirmed reservation/).waitFor();
  await layout(page);
  await accessible(page);
  await screenshot(page,"close-390",{fullPage:false});
  await button(dialog,"Review rewards").click();
  await page.getByLabel("Reward amount",{exact:true}).nth(1).waitFor();
  await page.route(origin+"/api/reports?*",route=>route.fulfill({status:503,json:{error:"Unavailable"}}));
  await button(page,"Settings").click();
  await button(page,"Review closure").click();
  await dialog.getByText(/report count unknown/).waitFor();
  assert.deepEqual(attempts,[]);
});

test("dashboard scopes each action to the right escrow and report without opening private content",async t=>{
  const mock = await reportsFixture(false,["Accepted","Submitted"]);
  const [paid,early] = mock.records;
  const other = {...sandbox,address:deployed.accounts.triager,title:"Second program"};
  const groups = [
    {project:sandbox,reports:[{id:paid.id,state:paid.state,awardId:paid.awardId,consentDeadline:1}]},
    {project:other,reports:[{id:early.id,state:early.state,consentDeadline:1}]},
  ];
  const {page,attempts} = await session(t,{...mock,path:"/dashboard",localReads:[],awardStatus:4,routes:async p=>{
    await mock.routes(p);
    await p.route(origin+"/api/dashboard",r=>r.fulfill({json:groups}));
    await p.route(origin+"/api/programs/"+other.address,r=>r.fulfill({json:{phase:"Open",timestamp:100,pending:null}}));
  }});
  await page.getByText("1 ready to claim").waitFor();
  const claim = page.getByRole("link",{name:/Claim reward for/});
  assert.equal(await claim.getAttribute("href"),"/rewards#report-"+paid.id);
  assert.equal(await page.getByRole("link",{name:/Renew consent for/}).getAttribute("href"),
    "/programs/"+other.address+"/reports#report-"+early.id);
  assert.equal(await page.getByText(/Test label|cUSDCMock/).count(),0);
  for (const width of [390,320,1280]) {
    await page.setViewportSize({width,height:844});
    if (width === 320) await button(page,"Dark mode").click();
    await layout(page);
    await accessible(page);
    await screenshot(page,"dashboard-"+width);
  }
  await claim.click();
  await page.locator('section[data-selected="true"]').getByText("Report "+paid.id.slice(0,8)).waitFor();
  await button(page,"Claim reward").waitFor();
  await page.goBack();
  await page.getByText("1 ready to claim").waitFor();
  await page.goForward();
  await page.locator('section[data-selected="true"]').getByText("Report "+paid.id.slice(0,8)).waitFor();
  await link(page,"All my programs").click();
  await page.getByText("1 ready to claim").waitFor();
  await link(page,"Report "+paid.id.slice(0,8)).click();
  await mock.restore(page);
  await page.getByText("Test label 0",{exact:true}).waitFor();
  assert.equal(await page.locator(".reports .item").nth(1).getAttribute("aria-expanded"),"false");
  await link(page,"All my programs").click();
  await page.getByText("1 ready to claim").waitFor();
  groups[0].reports = null;
  await button(page,"Refresh").click();
  await page.getByText(/Program roles unavailable/).waitFor();
  await page.getByRole("link",{name:/Renew consent for/}).waitFor();
  groups.splice(0);
  await button(page,"Refresh").click();
  await link(page,"Browse programs").click();
  await page.waitForURL(origin+"/programs");
  assert.deepEqual(attempts,[]);
});
