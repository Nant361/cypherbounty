import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { sandbox } from "../../backend/shared/program.ts";
import { draftKey } from "../src/lib/report-draft.ts";
import { button, connect, injectWallet, launch, link, origin } from "./browser.mjs";
import { accessible, layout, screenshot } from "./checks.mjs";

const account = "0x1111111111111111111111111111111111111111";
const other = { ...sandbox, address:"0x2222222222222222222222222222222222222222",
  version:2, triagerEpoch:1, title:"Second program" };
const scoped = "/programs/" + other.address;
const submitted = { id:"11111111-0000-4000-8000-000000000000", state:"Submitted", consentDeadline:10, needsHandoff:false };
const reviewed = { id:"22222222-0000-4000-8000-000000000000", state:"In review", consentDeadline:500, needsHandoff:false };
const rejected = { id:"33333333-0000-4000-8000-000000000000", state:"Rejected", consentDeadline:10, needsHandoff:true };
const rotated = { id:"44444444-0000-4000-8000-000000000000", state:"In review", consentDeadline:10, needsHandoff:true };
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function home(t, groups, drafts = []) {
  const context = await browser.newContext({viewport:{width:1280,height:850}});
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const unexpected = [];
  page.on("pageerror", e => unexpected.push(e.name));
  t.after(() => assert.deepEqual(unexpected, []));
  await injectWallet(page,account,async method => {
    unexpected.push(method);
    throw Error("Unexpected wallet prompt");
  });
  await page.addInitScript(entries => {
    for (const [key,expires] of entries) localStorage.setItem(key, JSON.stringify({expires,ciphertext:"private draft fixture"}));
  },drafts);
  const program = {phase:"Open",timestamp:100,pending:null,block:"10",cap:"100",settlement:172800,refundAfter:0};
  await page.route(/^https?:\/\//,route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    switch (url.pathname) {
      case "/api/auth/session": return route.fulfill({json:{wallet:account,role:"researcher"}});
      case "/api/auth/logout": return route.fulfill({json:{}});
      case "/api/programs": return route.fulfill({json:[sandbox,other]});
      case "/api/dashboard": return route.fulfill({json:groups});
      case "/api/program": return route.fulfill({json:program});
      case "/api"+scoped: return route.fulfill({json:{...program,project:other}});
      default:
        unexpected.push(url.pathname);
        return route.abort();
    }
  });
  await connect(page,"/dashboard");
  return page;
}

const section = (page,name) => button(page.getByRole("navigation",{name:"Researcher tools"}),name);

test("researchers can isolate follow-ups and exact report states without fetching private content",async t => {
  const page = await home(t,[{project:sandbox,reports:[submitted,reviewed,rejected]},{project:other,reports:[rotated]}]);
  await page.getByRole("link",{name:/Renew consent for/}).waitFor();
  await button(page,"View all reports").click();
  const status = page.getByLabel("Report status");
  await status.selectOption({label:"In review"});
  assert.equal(await link(page,"Report 22222222").getAttribute("href"),"/reports#report-"+reviewed.id);
  assert.equal(await link(page,"Report 44444444").getAttribute("href"),scoped+"/reports#report-"+rotated.id);
  assert.equal(await link(page,"Report 11111111").count(),0);
  await status.selectOption({label:"Needs action"});
  assert.equal(await page.getByRole("link",{name:/Review new triager for/}).getAttribute("href"),scoped+"/reports#report-"+rotated.id);
  assert.equal(await page.getByRole("link",{name:/Renew consent for/}).getAttribute("href"),"/reports#report-"+submitted.id);
  assert.equal(await link(page,"Report 22222222").count(),0);
  assert.equal(await link(page,"Report 33333333").count(),0);
  await screenshot(page,"research-followups");
  await status.selectOption({label:"Closed"});
  await button(page,"Show all reports").click();
  await link(page,"Report 33333333").waitFor();
  await section(page,"Rewards").click();
  await page.getByText("No eligible reports",{exact:true}).waitFor();
  await section(page,"Private reputation").click();
  assert.equal(await page.getByRole("link",{name:/View private earnings/}).getAttribute("href"),scoped+"/rewards#reputation");
  await section(page,"Settings").click();
  assert.equal(await page.getByRole("link",{name:/Report key for Second program/}).getAttribute("href"),scoped+"/reports");
  await layout(page);
  await accessible(page);
});

test("a follow-up filter distinguishes a clear queue from missing program or reward data",async t => {
  const groups = [{project:sandbox,reports:[reviewed,rejected]}];
  const page = await home(t,groups);
  await section(page,"My reports").click();
  await page.getByLabel("Report status").selectOption({label:"Needs action"});
  const clear = page.getByText("No reports need your attention.",{exact:true});
  await clear.waitFor();
  groups.push({project:other,reports:null});
  await button(page,"Refresh").click();
  await page.getByText(/Program roles unavailable/).waitFor();
  assert.equal(await clear.isVisible(),false);
  assert.equal((await section(page,"Rewards").innerText()).trim(),"Rewards");
  groups[1].reports = [{...rotated,needsHandoff:false,state:"Accepted",awardId:"0x"+"55".repeat(32)}];
  await button(page,"Refresh").click();
  await page.getByText(/Reward status unavailable/).waitFor();
  assert.equal(await clear.isVisible(),false);
  await section(page,"Rewards").click();
  assert.equal(await page.getByRole("link",{name:/Check reward for/}).getAttribute("href"),scoped+"/rewards#report-"+rotated.id);
  assert.equal(await link(page,"Report 22222222").count(),0);
  await section(page,"Overview").click();
  await link(page,"Report 22222222").waitFor();
});

test("drafts include programs without submitted reports, expire and stay scoped to this wallet",async t => {
  const future = Date.now()+600_000;
  const page = await home(t,[],[
    [draftKey(sandbox.address,account),Date.now()-1],
    [draftKey(sandbox.address,sandbox.owner),future],
    [draftKey(other.address,account),future],
  ]);
  await page.getByText("No reports yet",{exact:true}).waitFor();
  await section(page,"Settings").click();
  assert.equal(await page.getByRole("link",{name:/Report key for Second program/}).getAttribute("href"),scoped+"/submit");
  await section(page,"Drafts").click();
  const resume = page.getByRole("link",{name:/Resume draft/});
  assert.equal(await resume.getAttribute("href"),scoped+"/submit");
  assert.equal(await page.getByText(/private draft fixture/).count(),0);
  await page.setViewportSize({width:320,height:750});
  await button(page,"Dark mode").click();
  await layout(page);
  await accessible(page);
  await screenshot(page,"research-drafts-320");
  await page.evaluate(key => {
    localStorage.removeItem(key);
    window.dispatchEvent(new Event("cb-draft"));
  },draftKey(other.address,account));
  await link(page,"Browse programs").waitFor();
  assert.equal(await resume.count(),0);
  await page.evaluate(wallet => window.testSwitchAccount(wallet),sandbox.owner);
  await button(page.locator("main"),"Sign in").waitFor();
  assert.equal(await page.getByText(other.title).count(),0);
});

test("blocked storage can recover and a draft disappears at expiry without reloading",async t => {
  const page = await home(t,[]);
  await section(page,"Drafts").click();
  await link(page,"Browse programs").waitFor();
  await page.evaluate(()=>{
    const local = Object.getOwnPropertyDescriptor(window,"localStorage");
    window.restoreTestStorage = ()=>Object.defineProperty(window,"localStorage",local);
    Object.defineProperty(window,"localStorage",{configurable:true,get(){ throw Error("Storage disabled"); }});
    window.dispatchEvent(new Event("cb-draft"));
  });
  const error = page.getByRole("alert").filter({hasText:/Enable local storage/});
  await error.waitFor();
  assert.equal(await link(page,"Browse programs").count(),0);
  await page.evaluate(key=>{
    window.restoreTestStorage();
    localStorage.setItem(key,JSON.stringify({expires:Date.now()+2000,ciphertext:"draft fixture"}));
  },draftKey(sandbox.address,account));
  await button(error,"Retry").click();
  const resume = page.getByRole("link",{name:/Resume draft/});
  assert.equal(await resume.getAttribute("href"),"/submit");
  await link(page,"Browse programs").waitFor();
  assert.equal(await resume.count(),0);
});
