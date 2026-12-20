import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionResult, keccak256, parseAbi, toHex, zeroHash } from "viem";
import { explorer, sandbox } from "../../backend/shared/program.ts";
import { serializePending } from "../src/lib/receipt-recovery.ts";
import { button, connect, injectWallet, launch, origin } from "./browser.mjs";
import { accessible, layout, screenshot } from "./checks.mjs";

const wallet = "0x" + "17".repeat(20);
const tx = "0x" + "11".repeat(32), cancel = "0x" + "22".repeat(32), unrelated = "0x" + "33".repeat(32);
const blockHash = "0x" + "44".repeat(32);
const key = "cb-tx:" + sandbox.address + ":" + wallet;
const multi = parseAbi(["function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] results)"]);
const reserved = encodeFunctionResult({ abi: multi, functionName: "aggregate3", result: [
  { success: true, returnData: toHex(4, { size: 32 }) },
  { success: true, returnData: "0x" + "00".repeat(12) + wallet.slice(2) },
] });

test("a saved claim stays locked until a confirmed cancellation and gas checks need no signature", async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 320, height: 840 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const blocked = [];
  page.on("pageerror", error => blocked.push(error.name));
  await injectWallet(page, wallet, async method => { blocked.push(method); throw Error("Wallet signing disabled"); });
  let balance = 0n;
  await page.route(/^https?:\/\//, async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin) {
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const result = {
        "/api/auth/session": { wallet, role: "researcher" },
        "/api/programs": [sandbox],
        "/api/program": { phase: "Open", pending: null, timestamp: 100, cap: "100", settlement: 172800 },
        "/api/reports": [{ id: "12345678-1234-4333-8222-123456789abc", author: wallet, state: "Accepted", awardId: tx }],
      }[url.pathname];
      if (req.method() === "GET" && result) return route.fulfill({ json: result });
      blocked.push(req.method() + " " + url.pathname);
      return route.abort();
    }
    // Never forward an external request. Everything, including gas, is synthetic.
    if (!["bsc-testnet-dataseed.bnbchain.org", "bsc-testnet-rpc.publicnode.com"].includes(url.hostname) ||
        req.method() !== "POST") return route.abort();
    const { id, method, params = [] } = req.postDataJSON();
    const hash = params[0], blockNumber = "0x2a";
    const common = { blockNumber, blockHash, from: wallet, to: wallet, transactionIndex: "0x0", type: "0x0" };
    const result = {
      eth_chainId: "0x61",
      eth_getBalance: toHex(balance),
      eth_blockNumber: "0x2c",
      eth_getBlockByNumber: { number: blockNumber, hash: blockHash, transactions: [] },
      eth_call: params[0]?.data?.startsWith("0x82ad56cb") ? reserved : zeroHash,
      eth_getTransactionReceipt: hash === tx ? null : { ...common, transactionHash: hash, status: "0x1", logs: [] },
      eth_getTransactionByHash: hash === tx ? null : { ...common, hash, input: "0x", value: "0x0",
        nonce: hash === cancel ? "0x2" : "0x3" },
    }[method];
    if (result === undefined) { blocked.push(method); return route.abort(); }
    return route.fulfill({ json: { jsonrpc: "2.0", id, result }, headers: { "access-control-allow-origin": "*" } });
  });
  await connect(page, "/rewards");
  const claim = button(page, "Claim reward");
  await claim.waitFor();
  assert.ok(await claim.isEnabled());
  const saved = serializePending({ tx, to: sandbox.address, inputHash: keccak256("0x1234"), nonce: 2, sentAt: Date.now() - 3600000 });
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [key, saved]);
  await page.reload();
  await button(page, "Check receipt").click();
  await page.getByText(/No receipt found yet/).waitFor();
  await page.getByText(/Last checked/).waitFor();
  assert.ok(await claim.isDisabled());
  await button(page, "Sped up or cancelled?").click();
  const field = page.getByLabel("Replacement transaction hash");
  await field.fill(unrelated);
  await button(page, "Check replacement").click();
  await page.locator("main .tx").filter({ hasText: /same nonce/ }).waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), saved);
  assert.ok(await claim.isDisabled());
  await layout(page);
  await accessible(page);
  await screenshot(page,"replacement-320");
  await field.fill(cancel);
  await button(page, "Check replacement").click();
  await page.getByText(/Wallet cancellation confirmed/).waitFor();
  assert.equal(await page.locator("main .tx a").getAttribute("href"), explorer + "/tx/" + cancel);
  await page.locator("button:enabled").filter({ hasText: /^Claim reward$/ }).waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null);
  assert.equal(await button(page, "Check receipt").count(), 0);
  await button(page, "Check gas balance").click();
  await page.getByText(/Add tBNB from a BSC Testnet faucet/).waitFor();
  balance = 10n ** 15n;
  await button(page, "Refresh gas balance").click();
  await page.getByText("0.001 tBNB", { exact: true }).waitFor();
  assert.equal(await page.getByText(/Add tBNB from a BSC Testnet faucet/).count(), 0);
  await layout(page);
  assert.deepEqual(blocked, []);
});
