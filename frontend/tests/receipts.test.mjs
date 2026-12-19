import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeEventTopics, toHex, zeroAddress, zeroHash } from "viem";
import { demoReader } from "../../backend/server/demo.ts";
import { escrow } from "../../backend/shared/program.ts";
import { receipts } from "../../backend/shared/demo.ts";
import relay from "../../backend/packages/chain/deployments/bsc-release.json" with {type:"json"};
import sandbox from "../../backend/packages/chain/deployments/bsc-web.json" with {type:"json"};

const blockHash = toHex(978, {size:32});
const blockNumber = 8n;
const node = {
  getChainId: async()=>97, getBlockNumber: async()=>10n, getBlock: async()=>({hash:blockHash,number:blockNumber}),
};
function valid(hash) {
  const { address, operation, awardId, outcome } = receipts.find(item=>item.hash === hash);
  const topics = encodeEventTopics({abi:escrow.abi,eventName:"Finalized",args:{id:2n,operation,awardId}});
  return {
    transactionHash:hash,blockNumber,blockHash,to:address,status:"success",
    logs:[{transactionHash:hash,address,blockHash,blockNumber,logIndex:0,removed:false,topics,data:toHex(outcome,{size:32})}],
  };
}

test("verify fixed program receipts, sharing only concurrent RPC reads", async()=>{
  let reads=0;
  const check = demoReader(node, async hash=>{reads++;return valid(hash);});
  const [a,b] = await Promise.all([check(),check()]);
  assert.deepEqual(a,b);
  assert.equal(reads,7);
  assert.ok(a.every(r=>r.state==="verified" && r.block==="8"));
  assert.deepEqual(a.map(r=>r.hash),[relay.transactions.finalizeTopUp, relay.transactions.finalizeReserve,
    relay.transactions.finalizeClaim,relay.transactions.finalizeRefund,sandbox.transactions.finalizeOverBudget,
    sandbox.transactions.finalizeReserve,sandbox.transactions.finalizeClaim]);
  await check();
  assert.equal(reads,14);
});

test("an unavailable receipt never becomes a decline, and a mismatch never becomes success",async()=>{
  const check = demoReader(node,async hash=>{
    const entry=valid(hash);
    switch (hash) {
      case relay.transactions.finalizeTopUp: throw Error("no archive");
      case relay.transactions.finalizeReserve: entry.to=zeroAddress;break;
      case relay.transactions.finalizeClaim: entry.logs[0].topics[3]=zeroHash;break;
      case relay.transactions.finalizeRefund: entry.status="reverted";break;
      case sandbox.transactions.finalizeOverBudget: entry.logs[0].data=toHex(1,{size:32});break;
      case sandbox.transactions.finalizeReserve: entry.logs[0].removed=true;break;
    }
    return entry;
  });
  assert.deepEqual((await check()).map(r=>r.state),["unavailable","mismatch","mismatch","mismatch","mismatch","mismatch","verified"]);
});

test("a different chain, unconfirmed block or replaced block cannot verify a payout",async()=>{
  await assert.rejects(demoReader({...node,getChainId:async()=>56},valid)(), /Unexpected network/);
  const early = demoReader({...node,getBlockNumber:async()=>9n},valid);
  assert.ok((await early()).every(r=>r.state==="unavailable"));
  const reorg = demoReader({...node,getBlock:async()=>({hash:zeroHash})},valid);
  assert.ok((await reorg()).every(r=>r.state==="mismatch"));
});
