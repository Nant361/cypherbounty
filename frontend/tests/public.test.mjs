import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { launch, origin, button, link, connect, injectWallet, signIn } from "./browser.mjs";
import { ready, layout, accessible, screenshot } from "./checks.mjs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { hexToString, isAddressEqual } from "viem";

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

test("program page has readable desktop and mobile layouts in both themes", async t => {
  const page = await open(t, { reducedMotion: "reduce" });
  console.log("Chrome", browser.version());
  await page.goto(sandbox);
  await ready(page);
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
  await page.goto(sandbox);
  await ready(page);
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
  await button(page.locator("main"),"Connect wallet").click();
  await page.getByRole("dialog").getByText(/No browser wallet detected/).waitFor();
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

test("interrupted key registration retries with the same fingerprint and waits for the triager", async t => {
  const page = await open(t,{viewport:{width:390,height:844}});
  const author = privateKeyToAccount(generatePrivateKey());
  const pass = randomBytes(18).toString("hex");
  let registered = null;
  const requests = [];
  await injectWallet(page, author.address, async (method, [hex, from]) => {
    assert.equal(method,"personal_sign");
    assert.ok(isAddressEqual(from,author.address));
    const message = hexToString(hex);
    assert.ok(message.startsWith("Register my CipherBounty report encryption key."));
    requests.push(message);
    if (requests.length === 1) throw Error("User rejected signature");
    return author.signMessage({message});
  });
  await page.route(origin+"/api/auth/session",route=>route.fulfill({json:{wallet:author.address}}));
  await page.route(origin+"/api/program",route=>route.fulfill({json:{phase:"Open"}}));
  await page.route(origin+"/api/keys",route=>{
    if (route.request().method()==="POST") {
      const data = route.request().postDataJSON();
      assert.deepEqual(Object.keys(data).sort(),["armor","signature"]);
      assert.ok(data.armor.startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----"));
      registered = {...data,wallet:author.address,fingerprint:requests[1].split("Fingerprint ")[1]};
    }
    return route.fulfill({json:{own:registered,reviewer:null}});
  });
  await connect(page,"/submit");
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
  await page.locator("[name=passphrase]").fill(pass);
  await button(page,"Sign and register key").click();
  await button(page,"Check again").waitFor();
  assert.equal(requests.length,2);
  assert.ok(requests[0]===requests[1]);
  await layout(page);
  await accessible(page);
  const download = page.waitForEvent("download");
  await button(page,"Save backup").click();
  const backup = await download;
  assert.ok(backup.suggestedFilename().endsWith(".asc"));
  assert.equal(await backup.failure(),null);
  await button(page,"Check again").click();
  await button(page,"Unlock key").waitFor();
  assert.equal(await page.getByLabel("Title",{exact:true}).count(),0);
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
  await button(nav,"Projects").click();
  await link(nav,"Workspace").click();
  await page.getByText("Researcher wallet",{exact:true}).waitFor();
  await link(page,"View my reports").click();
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
  await page.locator("main").getByText("Connect your wallet").waitFor();
});
