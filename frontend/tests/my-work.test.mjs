import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { sandbox, short } from "../../backend/shared/program.ts";
import { launch, injectWallet, connect, chooseRole, origin, button, link } from "./browser.mjs";
import { layout, accessible, screenshot } from "./checks.mjs";

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const unassigned="0x0000000000000000000000000000000000000011";
const other={...sandbox,address:"0x0000000000000000000000000000000000000022",
  owner:sandbox.triager,triager:sandbox.owner,title:"Other program"};
async function open(t,account,projects=[sandbox],width=1280,role="researcher") {
  const context=await browser.newContext({viewport:{width,height:850},reducedMotion:"reduce"});
  const page=await context.newPage();
  const errors=[], reads=[];
  page.setDefaultTimeout(14000);
  page.on("pageerror",e=>errors.push(e.name));
  t.after(async()=>{ await context.close();assert.deepEqual(errors,[]); });
  await injectWallet(page,account,method=>{errors.push(method);throw Error("No signing");});
  await page.route(origin+"/api/auth/session",r=>r.fulfill({json:{wallet:account,role}}));
  await page.route(origin+"/api/auth/role",r=>{
    assert.equal(r.request().method(),"POST");
    role=r.request().postDataJSON().role;
    return r.fulfill({json:{wallet:account,role}});
  });
  await page.route(origin+"/api/auth/logout",r=>r.fulfill({json:{ok:true}}));
  await page.route(origin+"/api/dashboard",r=>r.fulfill({json:[]}));
  await page.route(origin+"/api/programs",r=>r.fulfill({json:projects}));
  await page.route(origin+"/api/program",r=>r.fulfill({json:{phase:"Open",keyRegistered:true,keyApproved:true,
    timestamp:1730000000,cap:"100",settlement:172800,pending:null,block:"100"}}));
  await page.route(origin+"/api/keys",r=>r.fulfill({json:{own:null,reviewer:null}}));
  await page.route(origin+"/api/reports?*",r=>{ reads.push(new URL(r.request().url()).searchParams.get("view"));return r.fulfill({json:[]}); });
  return {page,reads};
}

async function visitWork(page,path="/dashboard") {
  await connect(page,path);
  await button(page,"My work").waitFor();
  await page.goto(origin+"/work");
}

test("Researcher cannot create programs, even as the owner, until explicitly switching to Customer",async t=>{
  const {page,reads}=await open(t,sandbox.owner,[sandbox,other]);
  await connect(page,"/dashboard");
  await button(page,"My work").waitFor();
  for (const path of ["/","/programs","/programs/new","/workspace","/customer","/triage"]) {
    await page.goto(origin+path);
    await button(page,"My work").waitFor();
    assert.equal(await page.locator('a[href="/programs/new"]').count(),0,path);
    assert.equal(await button(page,"Projects").count(),0,path);
    assert.equal(await page.locator("main form").count(),0,path);
    assert.equal(await page.getByRole("navigation",{name:/Customer tools|Triager tools/}).count(),0,path);
    if(path==="/programs/new") {
      await button(page,"Switch to Customer").waitFor({timeout:2500});
      await layout(page);
      await accessible(page);
      await screenshot(page,"researcher-create-guard");
    }
  }
  assert.deepEqual(reads,[]);
  await page.goto(origin+"/programs/new");
  await button(page,"Switch to Customer").click();
  await page.locator("main form").waitFor();
  await button(page,"Review program").waitFor();
  await screenshot(page,"customer-create-program",{fullPage:false});
  await page.reload();
  await page.locator("main form").waitFor();
  await page.goto(origin+"/reports");
  await button(page,"Switch to Researcher").waitFor();
  assert.deepEqual(reads,[]);
});

test("Triager cannot create, manage funding, submit, view personal reports or claim in triage mode",async t=>{
  const {page,reads}=await open(t,sandbox.triager,[sandbox,other],390,"triager");
  await connect(page,"/triage");
  await page.getByRole("navigation",{name:"Triager tools"}).waitFor();
  for(const path of ["/programs/new","/sponsor","/submit","/reports","/rewards","/dashboard"]) {
    await page.goto(origin+path);
    await button(page,["/programs/new","/sponsor"].includes(path)?"Switch to Customer":"Switch to Researcher").waitFor();
    assert.equal(await page.locator("main form").count(),0);
    assert.equal(await page.locator('a[href="/programs/new"]').count(),0);
    await layout(page);
    if(path==="/programs/new") {
      await accessible(page);
      await screenshot(page,"triager-create-guard");
      await button(page,"Open navigation menu").click();
      const nav=page.getByRole("navigation",{name:"Mobile"});
      assert.equal(await button(nav,"Projects").count(),0);
      await button(nav,"My work").click();
      await nav.getByRole("link",{name:/Triager.*Sandbox/}).waitFor();
      assert.equal(await link(nav,"My reports").count(),0);
      assert.equal(await link(nav,"Rewards").count(),0);
      await layout(page);
      await screenshot(page,"triager-mobile-navigation",{fullPage:false});
      await button(page,"Close dialog").click();
    }
  }
  assert.ok(reads.every(view=>view==="inbox"));
});

test("a stale tab or failed role switch cannot unlock a customer draft",async t=>{
  const {page}=await open(t,sandbox.owner,[sandbox],390,"customer");
  await connect(page,"/programs/new");
  await button(page,short(sandbox.owner)).waitFor();
  await page.locator("main form").waitFor();
  await page.route(origin+"/api/auth/session",r=>r.fulfill({json:{wallet:sandbox.owner,role:"researcher"}}));
  let attempts=0;
  await page.route(origin+"/api/auth/role",r=>{
    attempts++;
    return r.fulfill({status:503,json:{error:"Role switch unavailable."}});
  });
  await page.reload();
  await button(page,"Switch to Customer").waitFor();
  assert.equal(attempts,0);
  assert.equal(await page.locator("main form").count(),0);
  await button(page,"Switch to Customer").click();
  await page.getByRole("alert").filter({hasText:"Role switch unavailable."}).waitFor();
  assert.equal(attempts,1);
  assert.equal(await page.locator("main form").count(),0);
  await button(page,"Open navigation menu").click();
  assert.equal(await button(page,"Projects").count(),0);
  await button(page,"Close dialog").click();
  await page.locator(".wallet-btn").click();
  const wallet=page.getByRole("dialog",{name:"Your wallet"});
  assert.equal(await button(wallet,"Sign in").count(),0);
  assert.equal(await link(wallet,"Choose another role").getAttribute("href"),"/login");
  await button(wallet,"Close dialog").click();
  await layout(page);
  await accessible(page);
});

test("My work can still resolve assignments for an existing signed-in session",async t=>{
  for(const [account,path,name] of [[unassigned,"/dashboard","Researcher"],[sandbox.owner,"/customer","Customer"],[sandbox.triager,"/triage","Triager"]]){
    const {page}=await open(t,account,[sandbox],1280,name.toLowerCase());
    await visitWork(page,path);
    await page.waitForURL(origin+path);
    await page.getByRole("navigation",{name:name+" tools"}).waitFor();
    await page.getByRole("heading",{level:1,name:name+" dashboard"}).waitFor();
    await layout(page);
    await screenshot(page,"work-"+name);
    await page.close();
  }
});

test("mixed assignments only show the active role on desktop and mobile",async t=>{
  const extra={...sandbox,address:"0x0000000000000000000000000000000000000099",title:"Second program"};
  const {page}=await open(t,sandbox.owner,[other,sandbox,extra],1280,"customer");
  await visitWork(page,"/customer");
  const main=page.locator("main");
  await main.getByRole("link",{name:/Customer.*Second program/}).waitFor();
  assert.equal(await main.getByRole("link",{name:/Triager.*Other program/}).count(),0);
  await layout(page);
  await accessible(page);
  await screenshot(page,"mixed-roles");
  await main.getByRole("link",{name:/Customer.*Sandbox/}).click();
  await page.waitForURL(origin+"/customer");
  await page.getByRole("navigation",{name:"Customer tools"}).waitFor();
  assert.equal(await page.getByLabel("Program",{exact:true}).locator("option").count(),2);
  const work=button(page,"My work");
  await work.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  assert.equal(await work.getAttribute("aria-expanded"),"false");
  await page.setViewportSize({width:320,height:780});
  const selector = page.getByLabel("Program",{exact:true});
  assert.ok((await selector.boundingBox()).width >= 250, "Mobile program names need a full row");
  assert.equal(await selector.locator("option:checked").textContent(),sandbox.title+" · "+short(sandbox.address));
  await layout(page);
  await button(page,"Dark mode").click();
  await button(page,"Open navigation menu").click();
  const menu=page.getByRole("navigation",{name:"Mobile"});
  await button(menu,"My work").click();
  await menu.getByRole("link",{name:/Customer.*Sandbox/}).waitFor();
  assert.equal(await menu.getByRole("link",{name:/Triager.*Other program/}).count(),0);
  assert.equal(await link(menu,"My reports").count(),0);
  assert.equal(await link(menu,"Rewards").count(),0);
  await layout(page);
  await screenshot(page,"my-work-mobile",{fullPage:false});
  await link(menu,"Choose another role").click();
  await main.getByRole("link",{name:/^Researcher/}).click();
  await page.waitForURL(origin+"/dashboard");
  await page.getByRole("navigation",{name:"Researcher tools"}).waitFor();
  await layout(page);
});

test("an unintended dashboard URL shows recovery, never another role's private controls",async t=>{
  const {page,reads}=await open(t,sandbox.triager,[sandbox],1280,"customer");
  await connect(page,"/sponsor");
  await button(page,"Switch to Triager").click();
  await page.getByRole("navigation",{name:"Triager tools"}).waitFor();
  assert.ok(!reads.includes("funding"));
  await page.evaluate(a=>window.testSwitchAccount(a),unassigned);
  await button(page,short(unassigned)).waitFor();
  await button(page.locator("main"),"Sign in").waitFor();
  assert.equal(await page.getByRole("navigation",{name:"Triager tools"}).count(),0);
  assert.equal(await button(page,"My work").count(),0);
});

test("legacy workspace links do not silently change the selected role",async t=>{
  const {page,reads}=await open(t,sandbox.triager,[sandbox],1280,"customer");
  await connect(page,"/workspace",origin,"Customer");
  await page.getByRole("heading",{name:"Customer access required"}).waitFor();
  await page.reload();
  await page.getByRole("heading",{name:"Customer access required"}).waitFor({timeout:4000});
  assert.deepEqual(reads,[]);
  await button(page,"Switch to Triager").click();
  await page.getByRole("navigation",{name:"Triager tools"}).waitFor();
});

test("a registry outage never sends the wallet to an arbitrary assignment",async t=>{
  const {page}=await open(t,sandbox.owner,[sandbox],1280,"customer");
  await page.route(origin+"/api/programs",r=>r.fulfill({status:503,json:{error:"Offline"}}));
  await visitWork(page,"/customer");
  await button(page,"Retry").waitFor();
  await link(page.locator("main"),"Choose another role").click();
  await page.getByRole("link",{name:/^Researcher/}).click();
  await page.waitForURL(origin+"/dashboard");
});

test("three Log in as links open role-specific login screens and keep the selected intent",async t=>{
  for (const [role,account,path] of [["Customer",sandbox.owner,"/customer"],["Triager",sandbox.triager,"/triage"],["Researcher",sandbox.owner,"/dashboard"]]) {
    const {page}=await open(t,account,[sandbox],role==="Customer"?320:1280,role.toLowerCase());
    await page.goto(origin);
    await button(page.getByRole("banner"),"Log in").click({timeout:3000});
    const dialog=page.getByRole("dialog");
    await dialog.getByRole("heading",{name:"Log in as"}).waitFor({timeout:3000});
    assert.equal(await dialog.getByRole("link").count(),3);
    assert.equal(await button(page,"Browser wallet").count(),0);
    assert.equal(await page.getByText(/Or connect on BSC/).count(),0);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem("test-connected")),null);
    await layout(page);
    await accessible(page);
    await screenshot(page,"login-choices-"+role,{fullPage:false});
    await dialog.getByRole("link",{name:new RegExp("^"+role)}).click();
    await page.waitForURL(origin+"/login/"+role.toLowerCase());
    await page.getByRole("heading",{level:1,name:"Log in as "+role}).waitFor();
    assert.equal(await page.evaluate(()=>sessionStorage.getItem("test-connected")),null);
    assert.equal(await page.locator(".wallet-btn").count(),0);
    if (role==="Customer") await button(page,"Dark mode").click();
    await layout(page);
    await accessible(page);
    await screenshot(page,"login-"+role);
    await button(page.locator("main"),"Browser wallet").click();
    await page.waitForURL(origin+path);
    await page.getByRole("navigation",{name:role+" tools"}).waitFor();
    await page.close();
  }
});

test("deep links keep their URL and cannot request wallet access before a role is chosen",async t=>{
  const {page}=await open(t,unassigned,[sandbox],320);
  const url=origin+"/reports?view=mine#report-12345678-1234-4333-8222-123456789abc";
  await page.goto(url);
  await button(page.locator("main"),"Choose role").click({timeout:3000});
  assert.equal(await button(page,"Browser wallet").count(),0);
  await chooseRole(page,"Researcher");
  await button(page,"Browser wallet").waitFor();
  await layout(page);
  await accessible(page);
  await button(page,"Choose another role").click();
  assert.equal(await button(page,"Browser wallet").count(),0);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem("test-connected")),null);
  await chooseRole(page,"Researcher");
  await button(page,"Browser wallet").click();
  await button(page,short(unassigned)).waitFor();
  assert.equal(page.url(),url);
});

test("a previously authorized provider alone cannot skip the role chooser in a fresh tab",async t=>{
  const {page}=await open(t,sandbox.owner);
  await page.addInitScript(()=>sessionStorage.setItem("test-connected","yes"));
  await page.goto(origin+"/work");
  await button(page.locator("main"),"Choose role").click({timeout:3000});
  const dialog=page.getByRole("dialog",{name:"Log in as"});
  await dialog.getByRole("link",{name:/^Researcher/}).click();
  await button(page,"Browser wallet").click();
  await page.waitForURL(origin+"/dashboard");
  await page.getByRole("navigation",{name:"Researcher tools"}).waitFor();
});

test("the standalone chooser works by keyboard before a wallet is installed",async t=>{
  const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:"reduce"});
  t.after(()=>context.close());
  const page=await context.newPage();
  page.setDefaultTimeout(14000);
  await page.goto(origin+"/login");
  const main=page.locator("main");
  const login=main.getByRole("navigation",{name:"Choose a role"});
  await login.waitFor();
  assert.equal(await login.getByRole("link").count(),3);
  assert.equal(await page.locator(".wallet-btn").count(),0);
  assert.equal(await page.getByText(/No browser wallet/).count(),0);
  await layout(page);
  await accessible(page);
  await screenshot(page,"login-desktop");
  await login.getByRole("link",{name:/^Researcher/}).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.waitForURL(origin+"/login/customer");
  await main.getByText(/No browser wallet detected/).waitFor();
  await page.setViewportSize({width:320,height:780});
  await layout(page);
  await accessible(page);
  await link(page,"Choose another role").press("Enter");
  await page.waitForURL(origin+"/login");
  await button(page,"Dark mode").click();
  await layout(page);
  await accessible(page);
  await screenshot(page,"login-mobile");
});

test("choosing a role cannot grant access, and the user can choose another without reconnecting",async t=>{
  const {page,reads}=await open(t,unassigned,[sandbox],1280,"customer");
  await page.goto(origin+"/login/customer");
  await button(page.locator("main"),"Browser wallet").click();
  await page.getByRole("heading",{name:"No programs yet"}).waitFor();
  assert.equal(await link(page.locator("main"),"Create program").getAttribute("href"),"/programs/new");
  await link(page,"Choose another role").click();
  await page.getByRole("link",{name:/^Triager/}).click();
  await page.getByRole("heading",{name:"No triage assignments"}).waitFor();
  await button(page,"Check assignments").click();
  await link(page,"Choose another role").click();
  await page.getByRole("link",{name:/^Researcher/}).click();
  await page.waitForURL(origin+"/dashboard");
  assert.deepEqual(reads,[]);
});
