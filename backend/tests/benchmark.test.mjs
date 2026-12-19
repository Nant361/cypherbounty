import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "viem";
import { inputProofs, settledAward } from "../scripts/benchmark-live.mjs";
import { dataSeedUrl, publicNodeUrl } from "../packages/chain/src/history.ts";
import relay from "../packages/chain/deployments/bsc-release.json" with {type:"json"};
import timings from "../packages/chain/relay-timings.json" with {type:"json"};
import { Decryption, ZamaSDK } from "@zama-fhe/sdk";
import { claimBatch, distribution, failover, relayerRecovery } from "../scripts/benchmark-measures.mjs";

test("nearest rank uses the 10th and 19th observations, and rejects invalid timing input", () => {
  const input = Array.from({length:20}, (_,i) => 20-i);
  assert.deepEqual(distribution(input), {count:20,p50Ms:10,p95Ms:19});
  assert.equal(input[0], 20);
  for (const invalid of [[], [NaN], [Infinity], [-1]]) assert.throws(() => distribution(invalid));
});

test("only a complete, ordered set of 20 successful claims produces a distribution", () => {
  const trace = "[PASS] test_ContendedClaims()\n" + Array.from({length:20}, (_,i) =>
    "  waitMs: " + i + "\n  paidMs: " + (i+1) + "\n").join("");
  assert.deepEqual(claimBatch(trace), {
    waiting:{count:20,p50Ms:9,p95Ms:18}, paidFromBurst:{count:20,p50Ms:10,p95Ms:19},
  });
  assert.throws(() => claimBatch(trace.replace("PASS","FAIL")));
  assert.throws(() => claimBatch(trace.replace("  paidMs: 20","")));
  assert.throws(() => claimBatch(trace.replace("  waitMs: 16","  waitMs: 14")));
});

test("the receipt fallback and same-operation relayer retry restore all test doubles", async () => {
  const fetch = globalThis.fetch, decrypt = Decryption.prototype.decryptPublicValues;
  for (const run of [failover, relayerRecovery]) {
    const result = await run();
    assert.equal(result.count,20);
    assert.ok(result.p50Ms > 0 && result.p50Ms <= result.p95Ms);
    assert.equal(globalThis.fetch,fetch);
    assert.equal(Decryption.prototype.decryptPublicValues,decrypt);
  }
});

function mockRelay(t, intercept = () => undefined) {
  const steps = ["authorize", "reserve", "finalizeReserve", "claim", "finalizeClaim"];
  const times = [1797702848, 1797702925, 1797702937, 1797702964, 1797702977];
  t.mock.method(globalThis, "fetch", async (url,init) => {
    const {id,method,params} = JSON.parse(init.body);
    let result = intercept(new URL(url).origin, method);
    if (result !== undefined) return Response.json({id,jsonrpc:"2.0",result});
    if (method === "eth_chainId") result = "0x61";
    else if (method === "eth_getTransactionReceipt") {
      const n = 1 + steps.findIndex(key => relay.transactions[key] === params[0]);
      result = {transactionHash:params[0], status:"0x1", to:relay.vault, logs:[],
        blockNumber:toHex(n), blockHash:toHex(n,{size:32})};
    } else {
      assert.equal(method, "eth_getBlockByNumber");
      const n = Number(params[0]);
      result = {number:params[0], hash:toHex(n,{size:32}), timestamp:toHex(times[n-1])};
    }
    return Response.json({id,jsonrpc:"2.0",result});
  });
  return times;
}

test("the payment reference uses matching canonical blocks and fails on timing drift", async t => {
  const times = mockRelay(t);
  assert.deepEqual(await settledAward(), timings);
  times[2]++;
  await assert.rejects(settledAward(), /Recorded Relay V2 block timings changed/);
});

test("a single verified RPC supports historical reads and all mocked SDK inputs", async t => {
  let unavailable;
  const attempts = [];
  mockRelay(t,(host,method)=>{
    if (host !== unavailable) return;
    attempts.push(method);
    throw Error("Synthetic RPC outage");
  });
  const encrypt = t.mock.method(ZamaSDK.prototype, "encrypt", async () => ({
    encryptedValues:[toHex(1,{size:32})], inputProof:"0x1234",
  }));
  for (unavailable of [dataSeedUrl, publicNodeUrl]) {
    assert.deepEqual(await settledAward(), timings);
    assert.equal((await inputProofs()).warmed.count,20);
    assert.deepEqual(attempts.splice(0),["eth_chainId","eth_chainId"]);
  }
  assert.equal(encrypt.mock.callCount(),42);
});

test("an RPC dropping out after verification still permits the full mocked SDK run", async t => {
  let primaryReads = 0, secondaryReads = 0;
  mockRelay(t,(host,method)=>{
    assert.equal(method,"eth_chainId");
    if (host === publicNodeUrl) secondaryReads++;
    if (host === dataSeedUrl && ++primaryReads > 1) throw Error("Synthetic RPC interruption");
  });
  const encrypt = t.mock.method(ZamaSDK.prototype, "encrypt", async () => ({
    encryptedValues:[toHex(1,{size:32})], inputProof:"0x1234",
  }));
  assert.equal((await inputProofs()).warmed.count,20);
  assert.ok(primaryReads > 1 && secondaryReads > 1);
  assert.equal(encrypt.mock.callCount(),21);
});

test("the live runner filters wrong-chain providers and refuses an unverified network", async t => {
  let valid = publicNodeUrl;
  const invalidReads = [];
  mockRelay(t,(host,method)=>{
    if (host === valid) return;
    if (method !== "eth_chainId") invalidReads.push(method);
    return "0x38";
  });
  assert.deepEqual(await settledAward(),timings);
  assert.deepEqual(invalidReads,[]);
  valid = null;
  await assert.rejects(settledAward(), /No RPC confirmed/);
  await assert.rejects(inputProofs(), /No RPC confirmed/);
});

test("a null historical receipt or block falls back after chain verification", async t => {
  const reads = [];
  mockRelay(t,(host,method)=>{
    if (method === "eth_chainId") return;
    if (host === dataSeedUrl) return null;
    reads.push(method);
  });
  assert.deepEqual(await settledAward(),timings);
  assert.equal(reads.filter(method=>method==="eth_getTransactionReceipt").length,5);
  assert.equal(reads.filter(method=>method==="eth_getBlockByNumber").length,5);
});
