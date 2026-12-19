import assert from "node:assert/strict";
import { node } from "@zama-fhe/sdk/node";
import { createPublicClient, createWalletClient, fallback, getContractAddress, http } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet as chain } from "viem/chains";
import { createEscrow } from "../packages/chain/src/index.ts";
import { dataSeedUrl, publicNodeUrl } from "../packages/chain/src/history.ts";
import relay from "../packages/chain/deployments/bsc-release.json" with {type:"json"};
import timings from "../packages/chain/relay-timings.json" with {type:"json"};
import { measure } from "./benchmark-measures.mjs";

async function verifiedTransports() {
  const probes = await Promise.all([dataSeedUrl, publicNodeUrl].map(async url => {
    const transport = http(url, {timeout:4000, retryCount:0});
    const client = createPublicClient({chain,transport});
    const id = await client.getChainId().catch(() => null);
    return id === chain.id ? transport : null;
  }));
  const ready = probes.filter(Boolean);
  assert.ok(ready.length, "No RPC confirmed BSC Testnet chain 97");
  return ready;
}

export async function settledAward() {
  const clients = (await verifiedTransports()).map(transport => createPublicClient({chain,transport}));
  // A node may serve the head but return JSON-RPC null for historical data.
  async function historical(query) {
    for (const client of clients) {
      const value = await query(client).catch(() => null);
      if (value) return value;
    }
    throw Error("Historical receipt or block unavailable");
  }
  const stamps = {};
  let last = 0n;
  for (const method of ["authorize", "reserve", "finalizeReserve", "claim", "finalizeClaim"]) {
    const hash = relay.transactions[method];
    const receipt = await historical(client => client.getTransactionReceipt({hash}));
    assert.equal(receipt.transactionHash, hash);
    assert.equal(receipt.status, "success");
    assert.equal(receipt.to.toLowerCase(), relay.vault.toLowerCase());
    const block = await historical(client => client.getBlock({blockNumber:receipt.blockNumber}));
    assert.equal(block.hash, receipt.blockHash);
    assert.equal(block.number, receipt.blockNumber);
    assert.ok(block.number > last, "Unexpected Relay transaction order");
    last = block.number;
    stamps[method] = Number(block.timestamp);
  }
  const result = {
    reserveSeconds:stamps.finalizeReserve - stamps.reserve,
    claimSeconds:stamps.finalizeClaim - stamps.claim,
    awardSeconds:stamps.finalizeClaim - stamps.authorize,
  };
  assert.deepEqual(result, timings, "Recorded Relay V2 block timings changed");
  return result;
}

// Synthetic address and amount only. No funding transaction is signed or sent.
export async function inputProofs() {
  const account = privateKeyToAccount(generatePrivateKey());
  const transport = fallback(await verifiedTransports(), {retryCount:0});
  const client = createEscrow({
    escrow:getContractAddress({from:account.address,nonce:0n}), relayer:node({timeout:90_000}),
    publicClient:createPublicClient({chain,transport}), walletClient:createWalletClient({chain,account,transport}),
  });
  try {
    const start = performance.now();
    await client.prepareFunding("1");
    const firstCallMs = Math.round(performance.now()-start);
    const warmed = await measure(i => client.prepareFunding(String(i+2)));
    return { firstCallMs, warmed };
  } finally { client.dispose(); }
}
