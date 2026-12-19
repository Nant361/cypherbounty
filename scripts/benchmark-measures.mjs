import assert from "node:assert/strict";
import { mock } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Decryption } from "@zama-fhe/sdk";
import { node } from "@zama-fhe/sdk/node";
import { createPublicClient, createWalletClient, custom, decodeFunctionData, toHex } from "viem";
import { bscTestnet as chain } from "viem/chains";
import { createEscrow, programEscrowV2Abi as abi } from "../packages/chain/src/index.ts";
import { createReceiptReader, dataSeedUrl, publicNodeUrl } from "../packages/chain/src/history.ts";

export const samples = 20;

// Nearest rank. Keep the original order for checking queue and retry behavior.
export function distribution(values) {
  assert.ok(values.length > 0 && values.every(v => Number.isFinite(v) && v >= 0));
  const sorted = [...values].sort((a,b) => a-b);
  const percentile = p => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return { count: sorted.length, p50Ms: percentile(.50), p95Ms: percentile(.95) };
}

export async function measure(run) {
  const durations = [];
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    await run(i);
    durations.push(performance.now() - start);
  }
  return distribution(durations);
}

export function claimBatch(trace) {
  assert.match(trace, /\[PASS\] test_ContendedClaims\(\)/);
  const values = label => [...trace.matchAll(new RegExp("^ +"+label+": (\\d+) *$", "gm"))].map(m => Number(m[1]));
  const wait = values("waitMs"), paid = values("paidMs");
  assert.equal(wait.length, samples);
  assert.equal(paid.length, samples);
  assert.equal(wait[0], 0);
  for (let i = 0; i < samples; i++) {
    assert.ok(wait[i] >= (paid[i-1] ?? 0) && paid[i] >= wait[i]);
  }
  return { waiting: distribution(wait), paidFromBurst: distribution(paid) };
}

const word = n => toHex(n, { size: 32 });

export async function failover() {
  const requests = [];
  const fetch = mock.method(globalThis, "fetch", async (url, init) => {
    const {id, method, params} = JSON.parse(init.body);
    assert.equal(method, "eth_getTransactionReceipt");
    const origin = new URL(url).origin;
    requests.push(origin);
    await delay(10);
    const result = origin === dataSeedUrl ? null :
      { transactionHash:params[0], blockNumber:"0x123", status:"0x1", logs:[] };
    return Response.json({id, jsonrpc:"2.0", result});
  });
  try {
    const read = createReceiptReader();
    return await measure(async i => {
      requests.length = 0;
      const hash = word(i+1);
      assert.equal((await read(hash)).transactionHash, hash);
      assert.deepEqual(requests, [dataSeedUrl, publicNodeUrl]);
    });
  } finally { fetch.mock.restore(); }
}

export async function relayerRecovery() {
  const account = "0x2222222222222222222222222222222222222222";
  let pendingId, attempts;
  const transport = custom({
    async request({method, params}) {
      if (method === "eth_accounts") return [account];
      if (method === "eth_chainId") return "0x61";
      if (method === "eth_blockNumber") return "0x123";
      assert.equal(method, "eth_call");
      const {functionName} = decodeFunctionData({abi, data:params[0].data});
      const value = { pendingId, pendingOperation:3, pendingAward:100+pendingId,
        resultHandle:200+pendingId }[functionName];
      assert.notEqual(value, undefined);
      return word(value);
    },
  }, {retryCount:0});
  const client = createEscrow({
    escrow:"0x1111111111111111111111111111111111111111", relayer:node(),
    publicClient:createPublicClient({chain,transport}), walletClient:createWalletClient({chain,account,transport}),
  });
  const decrypt = mock.method(Decryption.prototype, "decryptPublicValues", async handles => {
    const handle = word(200+pendingId);
    assert.deepEqual(handles, [handle]);
    if (++attempts === 1) throw Error("Synthetic outage");
    return { clearValues:{[handle]:1}, abiEncodedClearValues:word(1), decryptionProof:"0x1234" };
  });
  try {
    return await measure(async i => {
      pendingId = i+1;
      attempts = 0;
      const id = BigInt(pendingId);
      await assert.rejects(client.prepareFinalization(id), /Synthetic outage/);
      await delay(25);
      const tx = await client.prepareFinalization(id);
      assert.equal(attempts, 2);
      assert.deepEqual(decodeFunctionData({abi,data:tx.data}), {functionName:"finalize",args:[id,1,"0x1234"]});
    });
  } finally {
    decrypt.mock.restore();
    client.dispose();
  }
}
