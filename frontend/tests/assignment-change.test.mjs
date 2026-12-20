// Requires web:seed:release for server-side routing. All browser API reads are fixtures.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import relay from "../../backend/packages/chain/deployments/bsc-release.json" with { type: "json" };
import { button, connect, injectWallet, launch, link, origin } from "./browser.mjs";
import { layout } from "./checks.mjs";

const path = "/programs/" + relay.vault;
const wallet = relay.replacement;
const original = {
  ...relay.policy, address: relay.vault, owner: relay.owner, initialTriager: relay.policy.triager,
  triagerEpoch: 1, firstBlock: relay.firstBlock, policyHash: relay.policyHash,
  runtimeHash: relay.runtimeHash, deployHash: relay.transactions.deploy,
};
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function open(t, project, entry = "/triage") {
  const context = await browser.newContext({ viewport: { width: 390, height: 850 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const unexpected = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(unexpected, []);
  });
  page.on("pageerror", error => unexpected.push(error.name));
  await injectWallet(page, wallet, async method => {
    unexpected.push(method);
    throw Error("No wallet operations allowed");
  });
  const snapshot = { project, phase: "Open", block: relay.firstBlock, timestamp: 100, pending: null,
    cap: project.cap, settlement: project.settlement, keyRegistered: true, keyApproved: true };
  await page.route(/^https?:\/\//, route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (request.method() === "GET") {
      switch (url.pathname + url.search) {
        case "/api/auth/session": return route.fulfill({ json: { wallet } });
        // Only the scoped snapshot changes. Catalog and inbox reads can still finish with old data.
        case "/api/programs": return route.fulfill({ json: [project] });
        case "/api" + path: return route.fulfill({ json: snapshot });
        case "/api" + path + "/reports?view=inbox":
          if (project.triager === wallet) return route.fulfill({ json: [] });
          break;
        case "/api" + path + "/keys":
          if (project.triager === wallet) return route.fulfill({ json: { own: { wallet }, reviewer: null } });
      }
    }
    unexpected.push(request.method() + " " + url.pathname + url.search);
    return route.abort();
  });
  await connect(page, path + entry);
  return { page, snapshot };
}

async function checkUnassigned(page) {
  await page.getByRole("heading", { name: "Researcher wallet" }).waitFor();
  assert.equal(await link(page, "View my reports").getAttribute("href"), path + "/reports");
  assert.equal(await link(page, "My work").getAttribute("href"), "/work");
  assert.equal(await button(page, "Accept triager role").count(), 0);
  assert.equal(await page.getByRole("navigation", { name: "Triager tools" }).count(), 0);
  await layout(page);
}

test("a legacy invitation still opens for a nominee who picked Customer",async t=>{
  const {page}=await open(t,{...original,nominee:wallet},"/workspace");
  await page.getByRole("heading",{name:"Triager invitation"}).waitFor({timeout:4000});
  assert.ok(await button(page,"Accept triager role").isEnabled());
  assert.equal(await link(page,"Review invitation").count(),0);
  assert.equal(await page.getByRole("navigation",{name:"Customer tools"}).count(),0);
});

test("a nominee can review the invitation in the workspace until the nomination expires", async t => {
  const { page, snapshot } = await open(t, { ...original, nominee: wallet });
  const review = link(page, "Review invitation");
  assert.equal(await review.getAttribute("href"), path + "/workspace");
  assert.equal(await button(page, "Accept triager role").count(), 0);
  assert.equal(await button(page, "Report inbox").count(), 0);
  await review.press("Enter");
  await page.waitForURL(origin + path + "/workspace");
  await page.getByRole("heading", { name: "Triager invitation" }).waitFor();
  assert.ok(await button(page, "Accept triager role").isEnabled());
  await layout(page);

  snapshot.project = original;
  await page.reload();
  await checkUnassigned(page);
});

test("refresh removes the triager tools and key form when the same wallet loses its assignment", async t => {
  const { page, snapshot } = await open(t, { ...original, triager: wallet, triagerEpoch: 2 });
  await page.getByText("No reports yet", { exact: true }).waitFor();
  await button(page, "Dark mode").click();
  await button(page, "Report inbox").press("Enter");
  await button(page, "Restore key").waitFor();

  snapshot.project = { ...original, triagerEpoch: 3 };
  await button(page, "Refresh").press("Enter");
  await checkUnassigned(page);
  assert.equal(await button(page, "Restore key").count(), 0);
  assert.equal(page.url(), origin + path + "/triage");
});
