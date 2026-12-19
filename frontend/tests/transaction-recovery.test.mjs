import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, zeroHash } from "viem";
import { sandbox } from "../../backend/shared/program.ts";
import { errorLabel, walletFailure } from "../src/lib/api.ts";
import { deployProgram, pendingKey, restoreDeployment } from "../src/lib/create-program.ts";
import { parsePending, receiptOutcome, serializePending, withOriginal } from "../src/lib/receipt-recovery.ts";
import { readTransaction, waitForReceipt } from "../src/lib/transactions.ts";

const { owner, triager, address } = sandbox;
const tx = "0x" + "12".repeat(32), hash = "0x" + "34".repeat(32), blockHash = "0x" + "ab".repeat(32);
const original = { hash: tx, from: owner, to: address, input: "0xabcdef01", value: 0n, nonce: 0 };
const replacement = { ...original, hash, blockHash, blockNumber: 42n };
const receipt = { transactionHash: hash, blockHash, blockNumber: 42n, from: owner, to: address, status: "success" };
const waiting = { tx, finish: 2n, to: address, inputHash: keccak256(original.input), sentAt: 1732000000000 };
const tracked = withOriginal(waiting, owner, [address], original);

test("saved receipts retain a verified nonce without calldata and read legacy hashes", () => {
  assert.deepEqual(parsePending(tx), { tx });
  assert.deepEqual(parsePending(tx + ":2"), { tx, finish: 2n });
  assert.equal(parsePending("missing"), undefined);
  const saved = serializePending(tracked);
  assert.equal(saved.includes(original.input), false);
  assert.deepEqual(parsePending(saved), tracked);
  assert.deepEqual(parsePending(serializePending(waiting)), waiting);
  for (const patch of [{ hash }, { from: triager }, { to: triager }, { value: 1n }, { input: "0x" }, { nonce: -1 }]) {
    assert.throws(() => withOriginal(waiting, owner, [address], { ...original, ...patch }), /original transaction/);
  }
});

test("only the original call or its verified speed-up can settle an action", () => {
  const outcome = (receiptPatch, txPatch) => receiptOutcome(tracked, owner, [address],
    { ...receipt, ...receiptPatch }, { ...replacement, ...txPatch });
  assert.equal(outcome({ transactionHash: tx }), "success");
  assert.equal(outcome(), "success");
  assert.equal(outcome({ status: "reverted" }), "reverted");
  assert.equal(outcome({ to: owner }, { to: owner, input: "0x" }), "cancelled");
  assert.equal(outcome({ to: triager }, { to: triager }), "replaced");
  assert.equal(outcome({}, { input: "0xff" }), "replaced");
  assert.equal(outcome({}, { value: 1n }), "replaced");
  assert.throws(() => receiptOutcome(waiting, owner, [address], receipt, replacement), /original nonce/);
  assert.throws(() => receiptOutcome(tracked, owner, [address], receipt), /same nonce/);
  for (const patch of [{ blockHash: zeroHash }, { blockNumber: 41n }, { nonce: 7 }, { from: triager }, { hash: tx }]) {
    assert.throws(() => outcome({}, patch), /same nonce/);
  }
  assert.throws(() => outcome({ transactionHash: tx, to: triager }), /another contract/);
  assert.throws(() => outcome({ from: triager }), /sending wallet/);
});

test("legacy hash-only transactions can recover the original nonce from a second provider", async t => {
  const providers = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { id, method } = JSON.parse(options.body);
    assert.equal(method, "eth_getTransactionByHash");
    providers.push(new URL(url).hostname);
    const result = providers.length === 1 ? null : { ...original, chainId: "0x61", type: "0x0", value: "0x0", nonce: "0x0" };
    return Response.json({ id, jsonrpc: "2.0", result });
  });
  const recovered = withOriginal(parsePending(tx), owner, [address], await readTransaction(tx));
  assert.equal(new Set(providers).size, 2);
  assert.equal(recovered.nonce, 0);
  assert.equal(receiptOutcome(recovered, owner, [address], receipt, replacement), "success");
});

test("checking a missing, shallow or orphaned receipt never resends a transaction", async t => {
  let found = false, tip = "0x2a", canonical = zeroHash, network = "0x61";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const { id, method } = JSON.parse(options.body);
    calls.push(method);
    const result = {
      eth_getTransactionReceipt: found ? { ...receipt, blockNumber: "0x2a", status: "0x1", logs: [] } : null,
      eth_chainId: network,
      eth_blockNumber: tip,
      eth_getBlockByNumber: { number: "0x2a", hash: canonical, transactions: [] },
    }[method];
    assert.notEqual(result, undefined);
    return Response.json({ id, jsonrpc: "2.0", result });
  });
  await assert.rejects(waitForReceipt(hash, true), /No receipt/);
  assert.deepEqual(calls, ["eth_getTransactionReceipt", "eth_getTransactionReceipt"]);
  found = true;
  await assert.rejects(waitForReceipt(hash, true), /three confirmations/);
  tip = "0x2c";
  await assert.rejects(waitForReceipt(hash, true), /current chain/);
  canonical = blockHash;
  assert.equal((await waitForReceipt(hash, true)).transactionHash, hash);
  network = "0x38";
  await assert.rejects(waitForReceipt(hash, true), /BSC Testnet/);
  assert.equal(calls.some(method => method.startsWith("eth_send")), false);
});

test("wallet errors use the provider cause instead of numeric fragments in transaction data", () => {
  const wrapped = cause => new Error("failed request with data 0x004001abc", { cause });
  assert.equal(walletFailure(wrapped(new Error("network error"))), undefined);
  assert.match(errorLabel(wrapped({code: 4001})), /declined/);
  assert.match(errorLabel(wrapped(new Error("User rejected simulated transaction"))), /declined/);
  assert.match(errorLabel(wrapped({code: -32002})), /already pending/);
  assert.match(errorLabel(wrapped({code: 4901})), /BSC Testnet/);
  assert.match(errorLabel(wrapped({name: "InsufficientFundsError"})), /tBNB/);
  assert.match(errorLabel(wrapped({data: {originalError: {message: "insufficient funds for gas"}}})), /tBNB/);
  assert.doesNotMatch(errorLabel(wrapped(new Error("network error"))), /4001|declined/);
});

test("deployments keep their recovery slot on ambiguous failures, but release it on a refusal or insufficient gas", async t => {
  const policy = { title: "Example program", description: "Synthetic reports only.", scope: ["Account"],
    rules: "Use a test wallet only.", cap: "2", settlement: 86400, triager };
  const saved = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  let calls = 0;
  const deploy = error => deployProgram(owner, {
    account: { address: owner }, getAddresses: async () => [owner], getChainId: async () => 97,
    sendTransaction: async () => { calls++; if (error) throw error; return null; },
  }, policy, 10n);
  for (const error of [{code: 4001}, new Error("insufficient funds for gas")]) {
    await assert.rejects(deploy(error));
    assert.equal(restoreDeployment(owner), undefined);
  }
  await assert.rejects(deploy(new Error("Disconnected sending 0x4001ab")), /deployment hash/);
  assert.deepEqual(restoreDeployment(owner), { policy, hash: undefined });
  await assert.rejects(deploy(), /already exists/);
  assert.equal(calls, 3);
  saved.delete(pendingKey(owner));
  await assert.rejects(deploy(), /invalid hash/);
  assert.ok(restoreDeployment(owner));
});
