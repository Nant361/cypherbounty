// Requires web:seed:release and web:index. Uses only public metadata and read-only chain calls.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeFunctionResult, getAddress, keccak256, parseAbi, zeroHash } from "viem";
import relay from "../../backend/packages/chain/deployments/bsc-release.json" with { type: "json" };
import { tokenAbi } from "../../backend/shared/program.ts";
import { checkWrappingCall, underlying } from "../src/lib/wrapping.ts";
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
    const role = wallet === relay.owner ? "customer" : "researcher";
    await page.route(origin+"/api/auth/session", route => route.fulfill({json:{wallet,role}}));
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
  for(const [suffix,title] of [["workspace","Workspace"],["customer","Customer dashboard"],["triage","Triager dashboard"],
    ["reports","My reports"],["rewards","Rewards"],["submit","Submit report"]]) {
    await page.goto(origin+path+"/"+suffix);
    await page.getByText(/Could not confirm the current triager/).waitFor();
    await page.getByRole("heading",{name:title,exact:true}).waitFor();
    const selector = page.getByRole("combobox",{name:"Program",exact:true});
    await selector.waitFor();
    assert.equal(await selector.inputValue(),relay.vault);
    assert.equal(await link(page,"All programs").getAttribute("href"),"/programs");
    assert.equal(await link(page,"View program").getAttribute("href"),path);
    assert.equal(await button(page,"Sign in").count(),0);
    await page.setViewportSize({width:320,height:820});
    await layout(page);
  }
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

test("sponsor prepares only missing test tokens and can reuse the wrapped amount",async t=>{
  const page = await open(t);
  await page.setViewportSize({width:320,height:840});
  const code = "0x123456";
  const project = {...relay.policy,owner:relay.owner,address:relay.vault,runtimeHash:keccak256(code),triagerEpoch:1};
  const state = {phase:"Draft",project,pending:null};
  await page.route(origin+"/api/auth/session",route=>route.fulfill({json:{wallet:project.owner,role:"customer"}}));
  await page.route(origin+"/api/programs",route=>route.fulfill({json:[project]}));
  await page.route(endpoint,route=>route.fulfill({json:state}));
  await page.route(endpoint+"/keys",route=>route.fulfill({json:{own:null,reviewer:null}}));
  const multi = parseAbi(["function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] results)"]);
  const abi = [...tokenAbi,...parseAbi([
    "function available() view returns (bytes32)", "function underlying() view returns (address)",
    "function decimals() view returns (uint8)", "function symbol() view returns (string)",
    "function rate() view returns (uint256)", "function balanceOf(address) view returns (uint256)",
    "function allowance(address,address) view returns (uint256)",
  ])];
  const reads = {available:zeroHash,confidentialBalanceOf:zeroHash,isOperator:true,underlying,rate:1n,
    symbol:"cUSDCMock",decimals:6,balanceOf:250000n,allowance:0n};
  function read(data) {
    if (data.startsWith("0x82ad56cb")) {
      const {args:[calls]} = decodeFunctionData({abi:multi,data});
      return encodeFunctionResult({abi:multi,functionName:"aggregate3",
        result:calls.map(c=>({success:true,returnData:read(c.callData)}))});
    }
    const {functionName} = decodeFunctionData({abi,data});
    return encodeFunctionResult({abi,functionName,result:reads[functionName]});
  }
  const sent = [], receipts = new Map();
  await injectWallet(page,project.owner,async (method,[tx])=>{
    assert.equal(method,"eth_sendTransaction");
    const {functionName,args:[,amount]} = checkWrappingCall(project.owner,getAddress(tx.to),tx.data);
    sent.push([functionName,amount]);
    if (functionName==="mint") reads.balanceOf+=amount;
    if (functionName==="approve") reads.allowance=amount;
    if (functionName==="wrap") { reads.balanceOf-=amount; reads.allowance=0n; }
    const hash = keccak256(tx.data);
    receipts.set(hash,{transactionHash:hash,from:project.owner,to:tx.to,blockNumber:"0x21",
      blockHash:zeroHash,status:"0x1",logs:[],transactionIndex:"0x0",type:"0x0",gasUsed:"0x1234"});
    return hash;
  });
  await page.route(/^https:\/\//,async route=>{
    const req = route.request();
    if (req.method()!=="POST") return route.abort();
    const {id,method,params} = req.postDataJSON();
    const responses = {eth_getCode:code,eth_chainId:"0x61",eth_estimateGas:"0x70000",eth_blockNumber:"0x28"};
    const result = method==="eth_call" ? read(params[0].data) :
      method==="eth_getTransactionReceipt" ? receipts.get(params[0]) : responses[method];
    if (result===undefined) return route.abort();
    return route.fulfill({json:{jsonrpc:"2.0",id,result},headers:{"access-control-allow-origin":"*"}});
  });
  await connect(page,path+"/workspace");
  await page.evaluate(() => {
    Object.defineProperty(navigator,"clipboard",{value:undefined});
  });
  await button(page,"Copy workspace link").click();
  const invite = page.getByRole("dialog").getByLabel("Workspace link");
  assert.equal(await invite.inputValue(),origin+path+"/workspace");
  await page.keyboard.press("Escape");
  await button(page,"Prepare test tokens").click();
  const input = page.getByLabel(/Test amount/);
  await input.fill("11");
  await page.getByText(/Enter an amount above zero/).waitFor();
  assert.ok(await button(page,"Mint test tokens").isDisabled());
  await input.fill("1.25");
  await page.getByText(/Mint the remaining 1 USDCMock/).waitFor();
  await layout(page); await accessible(page);
  await screenshot(page,"sponsor-prepare");
  await button(page,"Mint test tokens").click();
  await button(page,"Approve wrap").click();
  await button(page,"Wrap tokens").waitFor();
  await input.fill("1");
  await button(page,"Clear allowance").waitFor();
  await button(page,"Use approved amount").click();
  await button(page,"Wrap tokens").click();
  const amount = page.getByLabel("Amount",{exact:true});
  await button(page,"Use wrapped amount").waitFor();
  assert.equal(await amount.inputValue(),"");
  await button(page,"Use wrapped amount").click();
  assert.equal(await amount.inputValue(),"1.25");
  await button(page,"Review deposit").click();
  await page.getByText(/Deposit 1.25 cUSDCMock/).waitFor();
  await page.keyboard.press("Escape");
  await button(page,"Dark mode").click();
  await layout(page); await accessible(page);
  await screenshot(page,"sponsor-wrapped");
  assert.deepEqual(sent,[["mint",1000000n],["approve",1250000n],["wrap",1250000n]]);
});
