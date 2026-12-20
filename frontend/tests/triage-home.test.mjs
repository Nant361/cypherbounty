import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { decodeFunctionData, encodeFunctionResult, multicall3Abi } from "viem";
import { programEscrowAbi } from "../../backend/packages/chain/src/abiV2.ts";
import { sandbox } from "../../backend/shared/program.ts";
import { button, connect, injectWallet, launch, origin } from "./browser.mjs";
import { accessible, layout, screenshot } from "./checks.mjs";
import { reportsFixture } from "./report-fixture.mjs";

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function triage(t, states, { path = "/triage", program, setup } = {}) {
  const fixture = await reportsFixture(true, states);
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await injectWallet(page, fixture.wallet, async method => {
    errors.push(method);
    throw Error("Unexpected wallet request");
  });
  await page.route(/^https:\/\//, route => route.abort());
  await page.route(origin + "/api/**", route => {
    errors.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  await page.route(origin + "/api/auth/session", route => route.fulfill({ json: { wallet: fixture.wallet, role:"triager" } }));
  await page.route(origin + "/api/programs", route => route.fulfill({ json: [sandbox] }));
  await page.route(origin + "/api/program", route => route.fulfill({ json: {
    phase: "Open", block: "100", timestamp: Math.floor(Date.now() / 1000), pending: null,
    cap: sandbox.cap, settlement: sandbox.settlement, refundAfter: 0, keyRegistered: true, ...program,
  } }));
  await fixture.routes(page);
  await setup?.(page, fixture.records);
  await connect(page, path, origin, "Triager");
  return { page, fixture };
}

test("the workspace bookmark opens all reports and keeps the key unlocked across filters", async t => {
  const { page, fixture } = await triage(t, ["Submitted", "In review", "Duplicate"], { path: "/workspace" });
  await fixture.restore(page);
  const rows = page.locator(".reports .item");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 3);
  assert.equal(await button(page, "New").count(), 1, "the triager can isolate new submissions");
  for (const [filter, state] of [["New", "Submitted"], ["In review", "In review"], ["Resolved", "Duplicate"]]) {
    await button(page, filter).click();
    assert.deepEqual(await rows.locator(".status").allTextContents(), [state]);
  }
  await button(page, "All").click();
  assert.equal(await rows.count(), 3);
  await page.setViewportSize({ width: 320, height: 760 });
  await layout(page);
  await accessible(page);
});

test("a filtered review stays open as its status changes, and Lock removes all report details", async t => {
  let reads = 0;
  const { page, fixture } = await triage(t, ["Submitted", "In review", "Rejected"], {
    setup(page) {
      page.on("request", request => { if (request.url() === origin + "/api/reports?view=inbox") reads++; });
    },
  });
  await page.getByRole("heading", { name: "Review queue" }).waitFor();
  assert.equal(await page.locator(".reports .item").count(), 0);
  await page.getByRole("button", { name: /New reports/ }).click();
  await fixture.restore(page);
  const rows = page.locator(".reports .item");
  await rows.click();
  await button(page, "Start review").click();
  await button(page, "Reject").click();
  await button(page, "Confirm rejection").click();
  await rows.first().getByText("Rejected").waitFor();
  assert.deepEqual(fixture.decisions, ["In review", "Rejected"]);
  assert.equal(await page.getByText("Test label 0").count(), 1);
  await button(page, "Review history").click();
  assert.deepEqual(await rows.locator(".status").allTextContents(), ["Rejected", "Rejected"]);
  await rows.last().click();
  await page.locator(".review-log").getByText("Rejected").waitFor();
  await button(page, "Encryption").click();
  await button(page, "Copy fingerprint").waitFor();
  await button(page, "Report inbox").click();
  await rows.first().click();
  await page.getByText("Test label 0").waitFor();
  await button(page, "Lock").click();
  await button(page, "Unlock key").waitFor();
  assert.equal(await page.getByText("Test label 0").count(), 0);
  assert.equal(await rows.count(), 0);
  assert.equal(reads, 3, "one initial inbox read and one per decision");
});

test("only verified rewards awaiting authorization appear, with expired consent called out", async t => {
  const statuses = [99, 0, 4];
  const { page, fixture } = await triage(t, ["Accepted", "Remediated", "Closed", "Submitted"], {
    async setup(page, records) {
      records[0].consent.deadline += 3600;
      await page.route(/^https:\/\/bsc-testnet-/, async route => {
        const { id, params, method } = route.request().postDataJSON();
        assert.equal(method, "eth_call");
        const { args: [calls] } = decodeFunctionData({ abi: multicall3Abi, data: params[0].data });
        const result = encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: calls.map(call => {
          const { functionName, args: [award] } = decodeFunctionData({ abi: programEscrowAbi, data: call.callData });
          const index = records.findIndex(record => record.awardId === award);
          assert.ok(index >= 0 && index < 3, "only accepted award references go to the chain");
          assert.ok(["statusOf", "recipientOf"].includes(functionName));
          return { success: true, returnData: encodeFunctionResult({ abi: programEscrowAbi, functionName,
            result: functionName === "statusOf" ? statuses[index] : records[index].author }) };
        }) });
        return route.fulfill({ json: { id, jsonrpc: "2.0", result }, headers: { "access-control-allow-origin": "*" } });
      });
    },
  });
  const error = page.getByRole("alert").filter({ hasText: /authorization/i });
  await error.waitFor();
  assert.equal(await button(page, "Authorizations").textContent(), "Authorizations");
  statuses[0] = 0;
  await button(error, "Retry").click();
  const queue = page.getByRole("button", { name: /Ready to authorize/ });
  await queue.waitFor();
  assert.match(await queue.innerText(), /\b1\b/);
  await layout(page);
  await accessible(page);
  await screenshot(page, "triager-overview");
  await button(page, "Dark mode").click();
  await page.setViewportSize({ width: 320, height: 760 });
  await layout(page);
  await accessible(page);
  await screenshot(page, "triager-overview-mobile");
  await queue.click();
  await fixture.restore(page);
  const rows = page.locator(".reports .item");
  assert.deepEqual(await rows.locator(".status").allTextContents(), ["Accepted"]);
  await rows.first().click();
  await button(page, "Authorize reward").waitFor();
  await rows.first().click();
  await button(page, "Waiting for consent").click();
  assert.deepEqual(await rows.locator(".status").allTextContents(), ["Remediated"]);
  await rows.last().click();
  await page.getByText(/researcher must renew consent/).waitFor();
  assert.equal(await button(page, "Authorize reward").count(), 0);
  await button(page,"All").click();
  assert.deepEqual(await rows.locator(".status").allTextContents(), ["Accepted", "Remediated"]);
  await layout(page);
});

test("first-time triagers can set up encryption while the inbox is unavailable", async t => {
  const { page } = await triage(t, [], { program: { keyRegistered: false }, async setup(page) {
    await page.route(origin + "/api/keys", route => route.fulfill({ json: { own: null, reviewer: null } }));
    await page.route(origin + "/api/reports?*", route => route.fulfill({ status: 503, json: { error: "Inbox unavailable" } }));
  } });
  await page.getByRole("alert").filter({ hasText: "Inbox unavailable" }).waitFor();
  assert.equal(await page.getByText("No reports yet").count(), 0);
  await button(page, "Set up encryption").click();
  await button(page, "Create and sign key").waitFor();
  await layout(page);
  await accessible(page);
});

test("an empty review queue offers the key settings and a single public program link", async t => {
  const { page } = await triage(t, []);
  await page.getByText("No reports yet").waitFor();
  assert.equal(await page.getByRole("link", { name: "View program" }).count(), 1);
  await button(page, "Check report key").click();
  await button(page, "Restore key").waitFor();
});
