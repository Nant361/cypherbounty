// Requires the public Lab registry entry (web:seed:lab). No wallet secrets or transactions.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readKey } from "openpgp";
import { makeKey } from "../src/lib/seal.ts";
import { sandbox, short } from "../../backend/shared/program.ts";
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

test("a role with two programs lets the wallet choose, switch and return to that role",async t=>{
  const project = {...lab.policy,address:lab.vault,owner:lab.owner};
  const reversed = {...sandbox,title:"Other assignment",address:"0x1111111111111111111111111111111111111111",
    owner:project.triager,triager:project.owner};
  const snapshot = {phase:"Open",keyRegistered:true,keyApproved:true,cap:"100",timestamp:1730000000,settlement:172800};
  for (const [login,role,wallet,section] of [["customer","Customer",lab.owner,"customer"],["triager","Triager",lab.policy.triager,"triage"]]) {
    const page = await open(t);
    await page.setViewportSize({width:390,height:844});
    const calls = [];
    await injectWallet(page,wallet,async method=>{calls.push(method);throw Error("No signing")});
    await page.route(origin+"/api/auth/session",route=>route.fulfill({json:{wallet,role:login}}));
    await page.route(origin+"/api/programs",route=>route.fulfill({json:[sandbox,project,reversed]}));
    for (const path of ["/api/program","/api"+base,"/api/programs/"+reversed.address]) {
      await page.route(origin+path,route=>route.fulfill({json:snapshot}));
    }
    await page.route(/\/api\/(?:programs\/0x\w+\/)?reports\?/,route=>route.fulfill({json:[]}));
    await page.route(/\/api\/(?:programs\/0x\w+\/)?keys$/,route=>route.fulfill({json:{own:null,reviewer:null}}));
    await page.goto(origin+"/login/"+login);
    await button(page.locator("main"),"Browser wallet").click();
    const choices = page.locator("main").getByRole("link",{name:new RegExp("^"+role+" ")});
    await choices.nth(1).waitFor();
    assert.equal(await choices.count(),2);
    await layout(page);
    await choices.filter({hasText:lab.policy.title}).click();
    await page.waitForURL(origin+base+"/"+section);
    const tools = page.getByRole("navigation",{name:role+" tools"});
    await tools.waitFor();
    const selector = page.getByRole("combobox",{name:"Program"});
    assert.equal(await selector.inputValue(),lab.vault);
    await selector.selectOption(sandbox.address);
    await page.waitForURL(origin+"/"+section);
    await tools.waitFor();
    assert.equal(await selector.inputValue(),sandbox.address);
    await selector.selectOption(lab.vault);
    await page.waitForURL(origin+base+"/"+section);
    await tools.waitFor();
    // Scoped page metadata can arrive after the controls when switching programs.
    await page.waitForFunction(name=>document.title.includes(name),role+" dashboard · "+lab.policy.title);
    assert.equal(await selector.inputValue(),lab.vault);
    await layout(page);
    await accessible(page);
    assert.equal(await selector.locator("option").count(),2);
    await link(page,"View program").click();
    await page.waitForURL(origin+base);
    const summary = page.locator("aside");
    assert.equal(await link(summary,"Open "+role.toLowerCase()+" dashboard").getAttribute("href"),base+"/"+section);
    assert.equal(await link(summary,"Submit report").count(),0);
    await link(page,"All programs").click();
    const other = page.locator(".program-item").filter({hasText:reversed.title});
    await other.waitFor();
    assert.equal(await link(page,"Create program").count(),login==="customer" ? 1 : 0);
    await button(page,"My programs").click();
    await other.waitFor({state:"hidden"});
    assert.equal(await page.locator(".program-item").count(),2);
    await button(page,"Show all programs").click();
    await other.waitFor();
    assert.deepEqual(calls,[]);
    await page.close();
  }
});

test("public intake explains customer approval and allows a fresh check before wallet setup",async t=>{
  const page = await open(t);
  let keyApproved = false;
  await page.route(origin+"/api"+base,route=>route.fulfill({json:{phase:"Open",keyRegistered:true,keyApproved}}));
  await page.goto(origin+"/programs");
  const labRow = page.locator(".program-item").filter({hasText:lab.policy.title});
  await labRow.getByText("Waiting for customer",{exact:true}).waitFor();
  await labRow.click();
  await page.locator("aside").getByText(/customer must approve/).waitFor();
  assert.equal(await link(page,"Submit report").count(),0);
  await page.setViewportSize({width:390,height:844});
  await layout(page);
  await link(page.locator(".banner"),"View address on BscScan").focus();
  await page.keyboard.press("Tab");
  assert.ok(await button(page,"Check again").evaluate(button=>button.matches(":focus")));
  await page.keyboard.press("Tab");
  assert.ok(await button(page,"Overview").evaluate(button=>button.matches(":focus")));
  await screenshot(page,"waiting-for-sponsor");
  keyApproved = true;
  await button(page,"Check again").click();
  await link(page,"Submit report").click();
  await button(page.locator("main"),"Choose role").waitFor();
});

test("both live escrows have distinct public policy, activity and scoped navigation",async t=>{
  const page = await open(t);
  await page.goto(origin+"/programs");
  await ready(page);
  const project = page.locator(".program-item").filter({hasText:lab.policy.title});
  await project.waitFor();
  await page.locator("input[type=search]").fill(lab.policy.scope[0]);
  const listQuery = "?" + new URLSearchParams({q:lab.policy.scope[0]});
  assert.equal(await project.getAttribute("href"),base+listQuery);
  await project.click();
  await page.waitForURL(origin+base+listQuery);
  await page.getByRole("heading",{name:lab.policy.title,exact:true}).waitFor();
  const nav = page.getByRole("navigation",{name:"Main"});
  await button(nav,"Researchers").click();
  assert.equal(await link(nav,"My reports").getAttribute("href"),base+"/reports");
  assert.equal(await link(nav,"Rewards").getAttribute("href"),base+"/rewards");
  await button(nav,"Projects").click();
  assert.equal(await link(nav,"Workspace").getAttribute("href"),base+"/workspace");
  await nav.getByText(short(lab.vault),{exact:true}).waitFor();
  await nav.getByText(lab.policy.title,{exact:true}).waitFor();
  assert.equal(await link(nav,"Create program").getAttribute("href"),"/programs/new");
  await page.keyboard.press("Escape");
  await button(page,"View scope").click();
  for(const item of lab.policy.scope)await page.locator(".tab-body").getByText(item,{exact:true}).waitFor();
  await button(page,"Rules").click();
  await page.locator(".tab-body").getByText(lab.policy.rules,{exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("tab"),"rules");
  await page.reload();
  await page.locator(".tab-body").getByText(lab.policy.rules,{exact:true}).waitFor();
  await page.getByText(lab.policyHash,{exact:true}).waitFor();
  assert.equal(await link(page,"View deployment on BscScan").getAttribute("href"),
    "https://testnet.bscscan.com/tx/"+lab.transactions.deploy);
  await page.setViewportSize({width:320,height:800});
  await layout(page); await accessible(page);
  await page.setViewportSize({width:1280,height:900});
  await button(page,"Onchain activity").click();
  assert.equal(new URL(page.url()).searchParams.get("tab"),"activity");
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
  assert.equal(await page.locator("input[type=search]").inputValue(),lab.policy.scope[0]);
  assert.equal(new URL(page.url()).search,listQuery);
});

test("Lab stays selected through Home and mobile navigation until an explicit Sandbox route",async t=>{
  const page = await open(t);
  const main = page.getByRole("navigation",{name:"Main"});
  const selector = page.getByRole("combobox",{name:"Program"});
  const home = async () => {
    await link(page,"CipherBounty").click();
    await page.waitForURL(origin+"/");
  };
  await page.goto(origin+base);
  await ready(page);
  await home();
  await button(main,"Researchers").click();
  await link(main,"My reports").click();
  await page.waitForURL(origin+base+"/reports");
  assert.equal(await selector.inputValue(),lab.vault);
  assert.ok(await selector.evaluate((el,name)=>el.selectedOptions[0].text.startsWith(name),lab.policy.title));

  await home();
  await page.reload();
  await ready(page);
  await page.setViewportSize({width:320,height:800});
  await button(page,"Open navigation menu").click();
  const mobile = page.getByRole("navigation",{name:"Mobile"});
  await button(mobile,"Projects").click();
  assert.equal(await link(mobile,"Workspace").getAttribute("href"),base+"/workspace");
  await button(mobile,"Researchers").click();
  await link(mobile,"Rewards").click();
  await page.waitForURL(origin+base+"/rewards");
  assert.equal(await selector.inputValue(),lab.vault);
  await layout(page);

  await page.goto(origin+"/reports");
  await ready(page);
  assert.equal(await selector.inputValue(),demo.vault);
  await home();
  await page.setViewportSize({width:1280,height:900});
  await button(main,"Researchers").click();
  assert.equal(await link(main,"My reports").getAttribute("href"),"/reports");
});

async function startLoginFromPublicPage(page,path,role="Researcher") {
  await page.goto(origin+path);
  await button(page.getByRole("banner"),"Log in").click();
  const chooser = page.getByRole("dialog",{name:"Log in as"});
  await chooser.getByRole("link",{name:new RegExp("^"+role)}).click({timeout:4000});
  await page.waitForURL(origin+"/login/"+role.toLowerCase());
  await button(page,"Browser wallet").click();
  await button(page.locator("main"),"Sign in").waitFor();
  await page.goBack();
  await page.waitForURL(origin+path);
  await ready(page);
}

test("the active program on Home is scoped to the connected wallet",async t=>{
  const page = await open(t);
  const {recipient,sponsor} = demo.accounts;
  const attempts = [];
  await injectWallet(page,recipient,async method=>{attempts.push(method);throw Error("Signing disabled")});
  await page.route(origin+"/api/auth/session",r=>r.fulfill({json:{wallet:null}}));
  await page.route(origin+"/api/auth/logout",r=>r.fulfill({json:{ok:true}}));
  await startLoginFromPublicPage(page,base);
  await button(page,short(recipient)).waitFor();
  await link(page,"CipherBounty").click();
  await page.waitForURL(origin+"/");
  const nav = page.getByRole("navigation",{name:"Main"});
  for(const [account,prefix] of [[sponsor,""],[recipient,base]]) {
    await page.evaluate(address=>window.testSwitchAccount(address),account);
    await button(page,short(account)).waitFor();
    await button(nav,"Researchers").click();
    assert.equal(await link(nav,"Rewards").getAttribute("href"),prefix+"/rewards");
    await page.keyboard.press("Escape");
  }
  assert.deepEqual(attempts,[]);
});

test("My programs clears on switch or disconnect without hiding public programs",async t=>{
  const page = await open(t);
  const {recipient,sponsor} = demo.accounts;
  const attempts = [];
  await injectWallet(page,recipient,async method=>{attempts.push(method);throw Error("Signing disabled")});
  await page.route(origin+"/api/auth/session",r=>r.fulfill({json:{wallet:null}}));
  await page.route(origin+"/api/auth/logout",r=>r.fulfill({json:{ok:true}}));
  await startLoginFromPublicPage(page,"/programs","Customer");
  const labRow = page.locator(".program-item").filter({hasText:lab.policy.title});
  await labRow.waitFor();
  await button(page,"My programs").click();
  await labRow.waitFor({state:"hidden"});
  await page.evaluate(address=>window.testSwitchAccount(address),sponsor);
  await button(page,"My programs").waitFor();
  await labRow.waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.locator(".program-item .status").filter({hasText:"Checking"}).first().waitFor({state:"hidden"});
  await layout(page);
  await accessible(page);
  await screenshot(page,"program-catalog");
  await button(page,"My programs").click();
  await button(page,short(sponsor)).click();
  await button(page,"Disconnect").click();
  await button(page,"Log in").waitFor();
  await labRow.waitFor();
  assert.equal(await button(page,"Clear filters").count(),0);
  assert.deepEqual(attempts,[]);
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
    await page.route(origin+"/api/auth/session",r=>r.fulfill({json:{wallet,role:triager ? "triager" : "customer"}}));
    await page.route(origin+"/api"+base+"/reports?view=inbox",r=>r.fulfill({json:[]}));
    await page.route(origin+"/api"+base+"/keys",r=>r.fulfill({json:{
      own:triager ? reviewer : null,reviewer:available ? reviewer : null,
    }}));
    if(triager)await page.addInitScript(([key,value])=>localStorage.setItem(key,value),
      ["cipherbounty:pgp:"+lab.vault+":"+wallet,privateKey]);
    await connect(page,base+"/workspace",origin,triager ? "Triager" : "Customer");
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
  await page.route(origin+"/api/auth/session",r=>r.fulfill({json:{wallet,role:"researcher"}}));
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
  await page.locator(".program-item").filter({hasText:lab.policy.title}).waitFor();
  assert.equal(await button(page,"My programs").count(),0);
  assert.equal(await link(page,"Create program").count(),0);
  assert.deepEqual(attempts,[]);
});
