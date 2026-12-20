import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, toHex, zeroHash } from "viem";
import deployment from "../../backend/packages/chain/deployments/bsc-testnet.json" with { type: "json" };
import browserDemo from "../../backend/packages/chain/deployments/bsc-web.json" with { type: "json" };
import { programEscrowAbi } from "../../backend/packages/chain/src/abiV2.ts";
import { sandbox } from "../../backend/shared/program.ts";
import { button, connect, injectWallet, launch, link, origin } from "./browser.mjs";
import { accessible, layout, screenshot } from "./checks.mjs";

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function customer(t, { path = "/customer", states = [], program = {} } = {}) {
  const context = await browser.newContext({ viewport: { width: 1240, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const blocked = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(blocked, []);
  });
  page.on("pageerror", error => blocked.push(error.name));
  await injectWallet(page, sandbox.owner, async method => {
    blocked.push(method);
    throw Error("No signing in customer navigation tests");
  });
  const reports = states.map((_, i) => ({
    id: (i + 1) + "0000000-1234-4333-8222-123456789abc", state: "Accepted",
    author: toHex(100 + i, { size: 20 }), awardId: toHex(i + 1, { size: 32 }), created: "2026-12-19T10:00:00Z",
  }));
  const data = {
    "/api/auth/session": { wallet: sandbox.owner, role: "customer" },
    "/api/programs": [sandbox],
    "/api/program": { phase: "Open", block: "100", timestamp: 200, refundAfter: 0,
      cap: "100", settlement: 172800, pending: null, keyRegistered: true, ...program },
    "/api/reports?view=funding": reports,
  };
  // Serve only customer metadata and local read results. A request for report content fails the test.
  await page.route(/^https?:\/\//, async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin) {
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const json = data[url.pathname + url.search];
      if (request.method() === "GET" && json) return route.fulfill({ json });
      blocked.push(request.method() + " " + url.pathname + url.search);
      return route.abort();
    }
    if (request.method() !== "POST" || !url.hostname.startsWith("bsc-testnet-")) return route.abort();
    const { method, id, params } = request.postDataJSON();
    let result = { eth_call: zeroHash, eth_chainId: "0x61", eth_blockNumber: "0x64" }[method];
    if (!result) { blocked.push(method); return route.abort(); }
    if (method === "eth_call" && params[0].data.startsWith("0x82ad56cb")) {
      const { args: [calls] } = decodeFunctionData({ abi: multicall3Abi, data: params[0].data });
      result = encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: calls.map(call => {
        const { functionName, args: [award] } = decodeFunctionData({ abi: programEscrowAbi, data: call.callData });
        const index = reports.findIndex(report => report.awardId === award);
        const demo = [deployment.awardId, browserDemo.awardId].includes(award);
        assert.ok((index >= 0 || demo) && ["statusOf", "recipientOf"].includes(functionName));
        const status = demo ? 6 : states[index];
        const author = demo ? deployment.accounts.recipient : reports[index].author;
        return { success: true, returnData: encodeFunctionResult({ abi: programEscrowAbi, functionName,
          result: functionName === "statusOf" ? status : author }) };
      }) });
    }
    return route.fulfill({ json: { id, jsonrpc: "2.0", result }, headers: { "access-control-allow-origin": "*" } });
  });
  await connect(page, path);
  return page;
}

test("workspace keeps funding first and remembers the customer's chosen section", async t => {
  const page = await customer(t, { path: "/workspace" });
  await button(page, "Authorize").waitFor();
  assert.ok(await button(page, "Overview").isVisible(), "the customer can reach Overview from the legacy workspace");
  await button(page, "Overview").press("Enter");
  await button(page, "Manage triager").press("Enter");
  await page.getByText(/fixed triager/).waitFor();
  await page.keyboard.press("Tab");
  assert.ok(await page.locator("main :focus").count(), "navigation stays inside the dashboard");
  await page.reload();
  await page.getByText(/fixed triager/).waitFor();
});

test("a new customer goes from setup to the first deposit", async t => {
  const page = await customer(t, { program: { phase: "Draft", keyRegistered: false } });
  await button(page, "Fund program").click();
  await button(page, "Prepare test tokens").waitFor();
});

test("the customer can share the workspace while waiting for a report key", async t => {
  const page = await customer(t, { program: { keyRegistered: false } });
  await page.getByText(/Ask the triager to register/).waitFor();
  await page.setViewportSize({ width: 320, height: 840 });
  await button(page, "Manage triager").click();
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.sharedLink = text; };
  });
  await button(page, "Copy workspace link").click();
  assert.equal(await page.evaluate(() => window.sharedLink), origin + "/workspace");
  await layout(page);
  await accessible(page);
});

test("the overview opens the matching reservation and preserves an unsent amount only in memory", async t => {
  const page = await customer(t, { states: [0, 1, 3, 4, 6] });
  const list = page.getByRole("list", { name: "Outstanding allocations" });
  await list.waitFor();
  assert.equal(await list.getByRole("button").count(), 2);
  await layout(page);
  await accessible(page);
  await screenshot(page, "customer-overview");
  await button(page, "Dark mode").click();
  await page.setViewportSize({ width: 320, height: 840 });
  await layout(page);
  await accessible(page);
  await screenshot(page, "customer-overview-mobile");
  await list.getByRole("button", { name: /30000000/ }).click();
  await page.locator('section[data-selected="true"]').getByText("Report 30000000").waitFor();
  const amount = page.getByLabel("Reward amount", { exact: true });
  await amount.fill("5.321987");
  await button(page, "Overview").click();
  await list.getByRole("button", { name: /30000000/ }).click();
  assert.equal(await amount.inputValue(), "5.321987");
  assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes("5.321987")), false);
  await button(page, "Overview").click();
  await button(page, "View all rewards").click();
  await amount.nth(1).waitFor();
  assert.equal(await amount.first().inputValue(), "");
  assert.equal(await amount.nth(1).inputValue(), "5.321987");
});

test("a failed award check can recover without showing an empty queue", async t => {
  const states = [99];
  const page = await customer(t, { states });
  const alert = page.getByRole("alert").filter({ hasText: /allocation/i });
  await alert.waitFor();
  assert.equal(await page.getByText(/No outstanding allocations/).count(), 0);
  states[0] = 1;
  await button(alert, "Retry").click();
  await page.getByRole("list", { name: "Outstanding allocations" }).getByRole("button", { name: /10000000/ }).waitFor();
});

test("after the reservation deadline the customer can review the refund instead", async t => {
  const page = await customer(t, { states: [1], program: { phase: "Intake closed", refundAfter: 200 } });
  await button(page, "View refund").click();
  assert.ok(await button(page, "Review refund").isEnabled());
});

test("a pending deposit links to its existing operation without another funding request", async t => {
  const page = await customer(t, { program: { phase: "Draft", pending: { id: "12", operation: "Deposit", award: zeroHash } } });
  await link(page, "View pending deposit").click();
  assert.equal(new URL(page.url()).hash, "#pending-operation");
  assert.equal(await button(page, "Fund program").count(), 0);
  await button(page, "Finalize deposit").waitFor();
});

test("an unconfirmed reservation remains visible until the proof is finalized", async t => {
  const pending = { id: "15", operation: "Reservation", award: toHex(1, { size: 32 }) };
  const page = await customer(t, { states: [2], program: { pending } });
  await button(page, "View all rewards").waitFor();
  const report = page.getByRole("button", { name: /10000000.*Reserving/ });
  assert.ok(await report.isVisible(), "a reservation still needs confirmation");
  await report.click();
  await link(page, "View pending operation").click();
  assert.equal(new URL(page.url()).hash, "#pending-operation");
  assert.equal(await button(page, "Review reservation").count(), 0);
});

test("a settled program keeps its payment history accessible", async t => {
  const page = await customer(t, { states: [6], program: { phase: "Settled" } });
  await button(page, "Review payments").click();
  await page.locator("section.panel").filter({ hasText: "Report 10000000" }).getByText("Paid", { exact: true }).waitFor();
  assert.equal(await button(page, "Review reservation").count(), 0);
});
