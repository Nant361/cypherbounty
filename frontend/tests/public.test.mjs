import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { launch, origin, button, link, connect, injectWallet, signIn, chooseRole } from "./browser.mjs";
import { ready, layout, accessible, screenshot } from "./checks.mjs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { hexToString, isAddressEqual } from "viem";
import { createSiweMessage } from "viem/siwe";

const deployed = JSON.parse(readFileSync("backend/packages/chain/deployments/bsc-testnet.json", "utf8"));
const web = JSON.parse(readFileSync("backend/packages/chain/deployments/bsc-web.json", "utf8"));
const sandbox = origin + "/programs/" + deployed.vault;
const programRoutes = [
  ["Researchers", "My reports", sandbox + "/reports"],
  ["Researchers", "Rewards", sandbox + "/rewards"],
  ["Projects", "Workspace", sandbox + "/workspace"],
  [null, "Programs", origin + "/programs"],
];
async function checkDestination(page,label,url) {
  await page.waitForURL(url);
  await page.getByRole("heading",{name:label,exact:true}).waitFor();
  const title = label + (url.startsWith(sandbox) ? " · CipherBounty Sandbox" : "") + " | CipherBounty";
  await page.waitForFunction(expected=>document.title===expected,title);
}
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function external(page, target, url) {
  const context = page.context();
  // Verify the browser destination without making calls to external websites.
  await context.route(url, route => route.fulfill({ contentType:"text/plain", body:"Destination verified" }));
  const opened = context.waitForEvent("page");
  await target.click();
  const popup = await opened;
  await popup.waitForURL(url, { waitUntil:"commit",timeout:8000 });
  assert.equal(popup.url(), url);
  await popup.close();
}

async function open(t, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1487, height: 1058 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  page.on("console", e => { if (e.type() === "error") errors.push("browser console error"); });
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  return page;
}

async function openReadySandbox(page) {
  // The seed has no triager key. Prime the program query through the catalog so
  // the server-rendered snapshot cannot mask the ready-state fixture.
  await page.route(origin+"/api/program", route=>route.fulfill({json:{phase:"Open", keyRegistered:true}}));
  await page.goto(origin+"/programs");
  const row = page.locator(".program-item").filter({hasText:"CipherBounty Sandbox"});
  await row.getByText("Open",{exact:true}).waitFor();
  await row.click();
  await page.waitForURL(sandbox);
  await ready(page);
}

test("program page has readable desktop and mobile layouts in both themes", async t => {
  const page = await open(t, { reducedMotion: "reduce" });
  console.log("Chrome", browser.version());
  await openReadySandbox(page);
  await link(page,"Submit report").waitFor();
  assert.equal(await page.title(), "CipherBounty Sandbox | CipherBounty");
  assert.equal(await page.locator(".landscape img").getAttribute("fetchpriority"), "high");
  assert.equal(await page.locator(".landscape img").getAttribute("loading"), "eager");
  assert.equal(await page.evaluate(() => crossOriginIsolated), true);
  assert.equal(await page.locator(".wallet-btn").evaluate(b => getComputedStyle(b).transitionDuration), "0s");
  const sizes = [[1487,1058],[1280,800],[1101,850],[1024,768],[961,730],[900,760],[801,890],
    [768,1024],[701,890],[660,800],[551,810],[520,800],[430,890],[390,844],[375,812],[366,730],[360,800],[320,700]];
  for (const theme of ["light","dark"]) {
    if (theme === "dark") await button(page,"Dark mode").click();
    for (const [width,height] of sizes) {
      await page.setViewportSize({ width,height });
      await ready(page);
      await layout(page);
      if ([1487,1280,768,390,320].includes(width)) await screenshot(page,"program-" + theme + "-" + width);
      if ([1487,390].includes(width)) await accessible(page);
    }
  }
  await page.reload();
  await ready(page);
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await button(page, "Light mode").click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
});

test("scope, rules, confirmed sandbox events, explorer destinations, catalog and wallet gates", async t => {
  const page = await open(t, { permissions: ["clipboard-read", "clipboard-write"] });
  await openReadySandbox(page);
  await button(page,"View scope").click();
  await page.getByRole("heading", {name:"Out of scope"}).waitFor();
  await button(page,"Overview").click();
  await page.getByRole("button", {name:/Reward workflow/}).click();
  await page.getByRole("heading", {name:"Out of scope"}).waitFor();
  await button(page,"Rules").click();
  await page.getByText("What stays private").waitFor();
  await button(page,"Scope").click();
  await button(page,"Overview").click();
  await button(page,"Copy address").click();
  await button(page,"Address copied").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), deployed.vault);
  const bsc = "https://testnet.bscscan.com";
  assert.equal(await link(page,"View address on BscScan").getAttribute("href"), bsc + "/address/" + deployed.vault);
  assert.equal(await page.locator("a.item").first().getAttribute("href"), bsc + "/address/" + deployed.vault);
  await external(page, link(page,"View address on BscScan"), bsc + "/address/" + deployed.vault);
  await external(page, page.locator("a.item").first(), bsc + "/address/" + deployed.vault);
  await button(page,"Onchain activity").click();
  const paid = page.locator("a.item[href$='" + web.transactions.finalizeClaim + "']");
  await paid.waitFor({ timeout: 30000 });
  assert.match(await paid.innerText(),/Paid/);
  assert.match(await page.locator("a.item[href$='" + web.transactions.finalizeOverBudget + "']").innerText(),/Declined/);
  const refreshed = page.waitForResponse(origin + "/api/activity");
  await button(page,"Refresh").click();
  assert.ok((await refreshed).ok());
  await accessible(page);
  await screenshot(page,"activity");
  await external(page, paid, bsc + "/tx/" + web.transactions.finalizeClaim);
  await link(page,"All programs").click();
  await page.locator(".program-item").filter({hasText:"CipherBounty Sandbox"}).click();
  await link(page,"Submit report").click();
  await button(page.locator("main"),"Choose role").click();
  await chooseRole(page,"Researcher");
  await page.getByRole("dialog").getByText(/No browser wallet detected/).waitFor();
  await page.context().grantPermissions(["clipboard-write","clipboard-read"],{origin});
  await button(page,"Copy page link").click();
  await button(page,"Page link copied").waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),origin+"/submit");
  await page.getByText(/Local drafts and report keys stay/).waitFor();
  assert.equal(await link(page,"Get MetaMask").getAttribute("href"),"https://metamask.io/download/");
  await external(page, link(page,"Get MetaMask"),"https://metamask.io/download/");
  await accessible(page);
  await page.keyboard.press("Escape");
  await link(page,"Back to program").click();
  await page.waitForURL(sandbox);
  const header = page.getByRole("banner");
  for (const [group,label,url] of programRoutes) {
    if (group) await button(header,group).click();
    await link(header,group ? label : "Explore bounties").click();
    await checkDestination(page,label,url);
    assert.equal(await header.locator('nav button[aria-expanded="true"]').count(),0);
    await layout(page);
    await accessible(page);
  }
  await link(page,"CipherBounty").click();
  await page.waitForURL(origin+"/");
  await page.locator("main #privacy").waitFor();
});

test("mobile activity recovers from outages and keeps confirmed rows during a failed refresh", async t => {
  // Use a separate context because the two intentional 503 responses produce browser console errors.
  const context = await browser.newContext({ viewport:{ width:390, height:844 }, hasTouch:true, isMobile:true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });

  const paid = { action:"Claim", block:"149405302", hash:web.transactions.finalizeClaim, outcome:"Paid" };
  const declined = { action:"Reservation", block:"149405133", hash:web.transactions.finalizeOverBudget, outcome:"Declined" };
  const unavailable = { status:503, json:{error:"Activity unavailable."} };
  let response = unavailable;
  await page.route(origin + "/api/activity", route => {
    assert.equal(route.request().method(), "GET");
    return route.fulfill(response);
  });
  await page.goto(sandbox);
  await ready(page);
  await page.getByRole("button", {name:/^Onchain/}).tap();
  await page.getByText("Could not load activity from BSC Testnet.").waitFor();
  await layout(page);

  const refresh = button(page, "Refresh");
  const paidRow = page.locator("a.item[href$='" + paid.hash + "']");
  const declinedRow = page.locator("a.item[href$='" + declined.hash + "']");
  response = { json:[paid] };
  await button(page, "Retry").tap();
  await paidRow.waitFor();
  response = unavailable;
  await refresh.tap();
  const stale = page.getByRole("status").filter({hasText:"Refresh failed. Showing the last confirmed activity."});
  await stale.waitFor();
  assert.match(await paidRow.innerText(), /Paid/);
  await layout(page);

  response = { headers:{"X-CB-Activity-Partial":"1"}, json:[declined] };
  await refresh.tap();
  const partial = page.getByRole("status").filter({hasText:"Some confirmed activity is unavailable. Refresh to try again."});
  await partial.waitFor();
  assert.match(await declinedRow.innerText(), /Declined/);
  assert.equal(await stale.count(), 0);
  await layout(page);
  await accessible(page);
  await screenshot(page, "activity-partial-390");

  response = { json:[paid,declined] };
  await refresh.tap();
  await partial.waitFor({state:"detached"});
  await paidRow.waitFor();
  assert.ok(await declinedRow.isVisible());
  assert.equal(await stale.count(), 0);
  assert.equal(await button(page, "Retry").count(), 0);
});

test("mobile wallet handoff without clipboard access omits report references and query parameters",async t=>{
  const page = await open(t,{viewport:{width:320,height:844},hasTouch:true,isMobile:true});
  await page.goto(sandbox+"/reports?view=mine#report-12345678-1234-4333-8222-123456789abc");
  await ready(page);
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:undefined}));
  const target = page.url();
  await button(page.locator("main"),"Choose role").tap();
  await chooseRole(page,"Researcher");
  const copy = button(page,"Copy page link");
  await copy.waitFor();
  assert.equal(page.url(),target);
  await layout(page);
  await accessible(page);
  await screenshot(page,"wallet-handoff-320",{fullPage:false});
  await copy.tap();
  const manual = page.getByRole("dialog",{name:"Copy page link"});
  assert.equal(await manual.getByLabel("Page link").inputValue(),sandbox+"/reports");
  await layout(page);
  await page.keyboard.press("Escape");
  await copy.waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({state:"hidden"});
});

test("mobile menu, dialog keyboard operation and visible focus", async t => {
  const page = await open(t, { viewport:{ width: 390, height:844 }, hasTouch:true, isMobile:true });
  await page.goto(sandbox);
  await ready(page);
  await page.keyboard.press("Tab");
  assert.ok(await page.locator(".skip").evaluate(el => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none"));
  await page.keyboard.press("Enter");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await button(page,"Copy address").click();
  const manual = page.getByRole("dialog",{name:"Copy address"});
  assert.equal(await manual.getByLabel("Address",{exact:true}).inputValue(),deployed.vault);
  await page.keyboard.press("Escape");
  const menu = button(page,"Open navigation menu");
  const dialog = page.getByRole("dialog",{name:"Navigation"});
  await menu.focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await layout(page);
  await accessible(page);
  await screenshot(page,"navigation",{fullPage:false});
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.locator("button[aria-label='Open navigation menu']:focus-visible").waitFor();
  await menu.click();
  await button(dialog,"Close dialog").click();
  for (const [group,label,url] of programRoutes) {
    await menu.tap();
    if (group) await button(dialog,group).tap();
    await link(dialog,group ? label : "Explore bounties").tap();
    await dialog.waitFor({state:"hidden"});
    await checkDestination(page,label,url);
    await layout(page);
  }
});

test("interrupted key registration waits for intake and supports a guarded reset or same-key retry", async t => {
  const page = await open(t,{viewport:{width:390,height:844}});
  const author = privateKeyToAccount(generatePrivateKey());
  const pass = randomBytes(18).toString("hex");
  let registered = null;
  let keyRegistered = false, reviewer = null;
  const requests = [];
  const challenge = createSiweMessage({address:author.address, chainId:97, scheme:"http",
    domain:new URL(origin).host, version:"1", uri:origin, nonce:randomBytes(16).toString("hex")});
  await page.route(origin+"/api/auth/nonce",r=>r.fulfill({json:{message:challenge}}));
  await page.route(origin+"/api/auth/verify",r=>{
    assert.equal(r.request().postDataJSON().role,"researcher");
    return r.fulfill({json:{wallet:author.address,role:"researcher"}});
  });
  await injectWallet(page, author.address, async (method, [hex, from]) => {
    assert.equal(method,"personal_sign");
    assert.ok(isAddressEqual(from,author.address));
    const message = hexToString(hex);
    if (message === challenge) return author.signMessage({message});
    assert.ok(message.startsWith("Register my CipherBounty report encryption key."));
    requests.push(message);
    if (requests.length <= 2) throw Error("User rejected signature");
    return author.signMessage({message});
  });
  const registration = Promise.withResolvers();
  const context = page.context();
  await context.route(origin+"/api/auth/session",route=>route.fulfill({json:{wallet:author.address,role:"researcher"}}));
  await context.route(origin+"/api/program",route=>route.fulfill({json:{phase:"Open",keyRegistered}}));
  await context.route(origin+"/api/keys",async route=>{
    if (route.request().method()==="POST") {
      const data = route.request().postDataJSON();
      assert.deepEqual(Object.keys(data).sort(),["armor","signature"]);
      assert.ok(data.armor.startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----"));
      await registration.promise;
      registered = {...data,wallet:author.address,fingerprint:requests.at(-1).split("Fingerprint ")[1]};
    }
    return route.fulfill({json:{own:registered,reviewer}});
  });
  await page.goto(origin + "/submit");
  await page.getByText("Waiting for triager",{exact:true}).waitFor();
  assert.equal(await button(page.locator("main"),"Choose role").count(),0);
  keyRegistered = true;
  await button(page,"Check again").click();
  await button(page.locator("main"),"Choose role").click();
  const choices = page.getByRole("dialog",{name:"Log in as"});
  await choices.waitFor();
  assert.equal(await button(choices,"Browser wallet").count(),0);
  await chooseRole(page,"Researcher");
  await button(page,"Browser wallet").click();
  await page.getByText("Waiting for the triager’s key",{exact:true}).waitFor();
  assert.equal(await page.locator("[name=passphrase]").count(),0);
  reviewer = {wallet:deployed.accounts.triager};
  await button(page,"Check again").click();
  await button(page,"Dark mode").click();
  await page.locator("[name=passphrase]").fill(pass);
  await page.locator("[name=confirm]").fill(pass+"x");
  await button(page,"Create and sign key").click();
  await page.getByText("Passphrases must match.").waitFor();
  assert.equal(requests.length,0);
  await page.locator("[name=confirm]").fill(pass);
  await button(page,"Create and sign key").click();
  await page.getByText(/wallet declined/).waitFor();
  assert.equal(registered,null);
  await page.getByText("Finish key registration").waitFor();
  await layout(page);
  await accessible(page);
  await screenshot(page,"key-registration-pending");
  await button(page,"Start over").click();
  await button(page,"Cancel").click();
  const storageKey = "cipherbounty:pgp:" + deployed.vault + ":" + author.address;
  const draftKey = "cipherbounty:draft:97:" + deployed.vault + ":" + author.address;
  const hasKey = () => page.evaluate(name => !!localStorage.getItem(name), storageKey);
  assert.equal(await hasKey(),true);
  await page.evaluate(name => localStorage.setItem(name,"draft exists"),draftKey);
  await button(page,"Start over").click();
  await button(page,"Discard unregistered key").click();
  await page.getByText(/encrypted draft exists/).waitFor();
  assert.equal(await hasKey(),true);
  await page.evaluate(name => localStorage.removeItem(name),draftKey);
  await button(page,"Start over").click();
  await button(page,"Discard unregistered key").click();
  await page.getByText("Create a report key").waitFor();
  assert.equal(await hasKey(),false);
  await page.locator("[name=passphrase]").fill(pass);
  await page.locator("[name=confirm]").fill(pass);
  await button(page,"Create and sign key").click();
  await page.getByText(/wallet declined/).waitFor();
  await page.reload();
  await page.getByText("Finish key registration").waitFor();
  // Both tabs see a pending key. Hold the registration POST while the other
  // tab tries to discard it, then confirm that the registered key survives.
  const other = await context.newPage();
  other.setDefaultTimeout(10000);
  await injectWallet(other, author.address, () => { throw Error("Unexpected signature"); });
  await connect(other,"/submit");
  await button(other,"Start over").click();
  await page.locator("[name=passphrase]").fill(pass);
  const posting = page.waitForRequest(req => req.method()==="POST" && req.url()===origin+"/api/keys");
  try {
    await button(page,"Sign and register key").click();
    await posting;
    await button(other,"Discard unregistered key").click();
    await other.waitForFunction(async name => (await navigator.locks.query()).pending.some(l=>l.name===name),storageKey);
    assert.equal(await hasKey(),true);
  } finally { registration.resolve(); }
  await button(other,"Unlock key").waitFor();
  assert.equal(await hasKey(),true);
  await other.close();
  await page.getByLabel("Title",{exact:true}).waitFor();
  assert.equal(requests.length,3);
  assert.ok(requests[0]!==requests[1]);
  assert.ok(requests[1]===requests[2]);
  await layout(page);
  await accessible(page);
  const download = page.waitForEvent("download");
  await button(page,"Save backup").click();
  const backup = await download;
  assert.ok(backup.suggestedFilename().endsWith(".asc"));
  assert.equal(await backup.failure(),null);
  await page.locator("[name=title]").fill("Partially filled synthetic report");
  await page.getByText(/Draft saved/).waitFor();
  await page.reload();
  await button(page,"Unlock key").waitFor();
  assert.equal(await button(page,"Start over").count(),0);
  assert.equal(await page.getByLabel("Title",{exact:true}).count(),0);
  await page.locator("[name=passphrase]").fill(pass);
  await button(page,"Unlock key").click();
  await page.getByText(/Draft restored/).waitFor();
  assert.equal(await page.locator("[name=title]").inputValue(),"Partially filled synthetic report");
  // Simulate auth expiry before the latest evidence finishes saving.
  await page.locator("[name=evidence]").setInputFiles({name:"note.txt",mimeType:"text/plain",buffer:Buffer.from("Example")});
  await page.evaluate(wallet=>window.dispatchEvent(new CustomEvent("cb-expired",{detail:wallet})),author.address);
  await button(page,"Sign in").waitFor();
  assert.equal(await page.locator("[name=title]").count(),0);
  await signIn(page);
  await page.locator("[name=passphrase]").fill(pass);
  await button(page,"Unlock key").click();
  await page.getByText(/Draft restored/).waitFor();
  assert.equal(await page.locator("[name=evidence]").evaluate(el=>el.files[0].text()),"Example");
  await button(page,"Discard draft").click();
  await button(page,"Delete draft").click();
  await button(page,"Discard draft").waitFor({state:"detached"});
  assert.equal(await page.locator("[name=title]").inputValue(),"");
  assert.equal(await page.evaluate(name => localStorage.getItem(name) === null,draftKey),true);
  assert.equal(requests.length,3);
});

test("interrupted registration keeps the local key if the server now reports it registered", async t => {
  const page = await open(t, {viewport:{width:320,height:760}});
  const {address} = privateKeyToAccount(generatePrivateKey());
  const storage = "cipherbounty:pgp:" + deployed.vault + ":" + address;
  let registered = false;
  const requests = [];
  await injectWallet(page,address,async method => { requests.push(method); throw Error("Signing disabled"); });
  await page.addInitScript(name => localStorage.setItem(name,"synthetic-key-marker"),storage);
  await page.route(origin+"/api/auth/session",route=>route.fulfill({json:{wallet:address,role:"researcher"}}));
  await page.route(origin+"/api/program",route=>route.fulfill({json:{phase:"Open",keyRegistered:true}}));
  await page.route(origin+"/api/keys",route=>route.fulfill({json:{
    own:registered ? {wallet:address} : null,reviewer:{wallet:deployed.accounts.triager},
  }}));
  await connect(page,"/submit");
  await button(page,"Start over").click();
  await layout(page);
  await accessible(page);
  registered = true;
  await button(page,"Discard unregistered key").click();
  await button(page,"Unlock key").waitFor();
  assert.equal(await button(page,"Start over").count(),0);
  assert.equal(await page.evaluate(name=>localStorage.getItem(name)==="synthetic-key-marker",storage),true);
  assert.deepEqual(requests,[]);
});

test("wrong network, SIWE, account switch and disconnect clear private state without transactions", async t => {
  const page = await open(t);
  const one = privateKeyToAccount(generatePrivateKey());
  const two = privateKeyToAccount(generatePrivateKey());
  await injectWallet(page, one.address, async (method, params) => {
    assert.equal(method,"personal_sign");
    const [hex, from] = params;
    const signer = isAddressEqual(one.address,from) ? one : two;
    const message = hexToString(hex);
    assert.ok(message.startsWith(origin + " wants you to sign in with your Ethereum account:\n" + signer.address));
    return signer.signMessage({message});
  }, 56);
  await connect(page,"/reports");
  await button(page.locator("main"),"Switch network").click();
  await button(page,"Switch to BSC Testnet").click();
  await signIn(page);
  await page.getByText("No reports yet").waitFor();
  const nav = page.getByRole("navigation",{name:"Main"});
  assert.equal(await button(nav,"Projects").count(),0);
  await page.goto(origin+"/workspace");
  await link(page.locator("main"),"Choose another role").waitFor();
  assert.equal(await link(page,"Create program").count(),0);
  await button(nav,"My work").click();
  assert.equal(await link(nav,"Create program").count(),0);
  assert.equal(await link(nav,"Workspace").count(),0);
  await link(nav,"My reports").click();
  await page.getByText("No reports yet").waitFor();
  const logout = page.waitForResponse(origin+"/api/auth/logout");
  await page.evaluate(address => window.testSwitchAccount(address), two.address);
  await button(page.locator("main"),"Sign in").waitFor();
  assert.ok((await logout).ok());
  const oldSession = await page.context().request.get(origin+"/api/reports?view=mine", {headers:{"x-cb-account":one.address}});
  assert.equal(oldSession.status(),401);
  await signIn(page);
  await page.getByText("No reports yet").waitFor();
  await page.locator(".wallet-btn").click();
  await button(page,"Disconnect").click();
  await page.locator("main").getByText("Log in to continue").waitFor();
});
