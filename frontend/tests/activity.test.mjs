import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeEventTopics, toHex, zeroAddress, zeroHash } from "viem";
import { createReceiptReader, dataSeedUrl, publicNodeUrl } from "../../backend/packages/chain/src/history.ts";
import { createActivityReader } from "../../backend/server/chain.ts";
import { escrow } from "../../backend/shared/program.ts";
import demo from "../../backend/packages/chain/deployments/bsc-testnet.json" with { type: "json" };
import web from "../../backend/packages/chain/deployments/bsc-web.json" with { type: "json" };

const tip = 149405305n;
const paid = web.transactions.finalizeClaim;
const declined = web.transactions.finalizeOverBudget;
const rpc = { getBlockNumber: async () => tip, getLogs: async () => [] };
const missing = async () => { throw new Error("Unavailable"); };

// Synthetic logs exercise the actual escrow ABI without relying on an RPC.
function event(hash, blockNumber = tip - 3n, logIndex = 0) {
  const auth = hash === demo.transactions.authorize || hash === web.transactions.authorize;
  const kinds = { [demo.transactions.finalizeFund]:1, [demo.transactions.finalizeClaim]:3, [paid]:3 };
  const operation = kinds[hash] ?? 2;
  const awardId = operation === 1 ? zeroHash : web.awardId;
  const topics = auth
    ? encodeEventTopics({abi:escrow.abi,eventName:"AwardAuthorized",args:{awardId,recipient:demo.accounts.recipient}})
    : encodeEventTopics({abi:escrow.abi,eventName:"Finalized",args:{id:1n,operation,awardId}});
  return {address:escrow.address, transactionHash:hash, blockNumber, logIndex, topics,
    data:auth ? "0x" : toHex(hash === declined ? 0 : 1,{size:32}), removed:false};
}

function receipt(hash) {
  const log = event(hash);
  return {transactionHash:hash,blockNumber:log.blockNumber,to:escrow.address,status:"success",logs:[log]};
}

test("a successful JSON-RPC null receipt tries the other provider", async t => {
  const hosts = [];
  t.mock.method(globalThis,"fetch", async (url, init) => {
    const {id,method,params} = JSON.parse(init.body);
    assert.equal(method,"eth_getTransactionReceipt");
    assert.deepEqual(params,[paid]);
    hosts.push(new URL(url).origin);
    const result = hosts.length === 1 ? null :
      {transactionHash:paid,blockNumber:toHex(tip-3n),status:"0x1",logs:[]};
    return Response.json({id,jsonrpc:"2.0",result});
  });
  assert.equal((await createReceiptReader()(paid)).transactionHash,paid);
  assert.deepEqual(hosts,[dataSeedUrl,publicNodeUrl]);
});

test("one missing receipt preserves other events and recovers on the next refresh", async () => {
  let requests = 0, fail = true;
  const read = createActivityReader(rpc,async hash => {
    requests++;
    if (fail && hash === demo.transactions.authorize) return missing();
    return receipt(hash);
  });
  const [first, concurrent] = await Promise.all([read(),read()]);
  assert.deepEqual(first,concurrent);
  assert.equal(requests,8);
  assert.equal(first.entries.length,7);
  assert.equal(first.partial,true);
  assert.equal(first.entries.find(e => e.hash === paid).outcome,"Paid");
  assert.equal(first.entries.find(e => e.hash === declined).outcome,"Declined");
  fail = false;
  const second = await read();
  assert.equal(requests,9);
  assert.equal(second.entries.length,8);
  assert.equal(second.partial,false);
});

test("log rate limits still show verified receipts, and overlapping sources do not duplicate events", async () => {
  const reader = createActivityReader({...rpc, getLogs:missing}, receipt);
  assert.equal((await reader()).entries.length,8);
  assert.equal((await reader()).partial,true);
  const overlap = createActivityReader({...rpc,getLogs:async () => [event(paid),event(paid)]}, receipt);
  const feed = await overlap();
  assert.equal(feed.entries.length,8);
  assert.equal(feed.partial,false);
});

test("recent activity survives missing history and excludes removed, foreign and unconfirmed events", async () => {
  const read = createActivityReader({...rpc, getLogs:async () => [
    event(paid), event(declined,tip-4n), event(zeroHash,tip-2n),
    {...event(zeroHash),address:zeroAddress}, {...event(zeroHash),removed:true},
  ]},missing);
  const result = await read();
  assert.equal(result.partial,true);
  assert.deepEqual(result.entries.map(row=>row.hash),[paid,declined]);
});

test("missing or invalid receipts cannot turn an outage into a successful empty feed", async () => {
  const invalid = async hash => ({...receipt(hash),status:"reverted"});
  await assert.rejects(createActivityReader(rpc,invalid)(),/Activity unavailable/);
  await assert.rejects(createActivityReader({...rpc,getLogs:missing},missing)(),/Activity unavailable/);
});
