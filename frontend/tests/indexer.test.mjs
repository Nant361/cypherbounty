import { test } from "node:test";
import assert from "node:assert/strict";
import { toHex, encodeEventTopics, zeroAddress, zeroHash } from "viem";
import { isolatedDatabase } from "./isolated.mjs";
import { sandbox, escrow } from "../../backend/shared/program.ts";

test("confirmed log replay, duplicate deliveries, checkpoint recovery and a block replacement", async t=>{
  const db = await isolatedDatabase(t);
  const {indexProgram} = await import("../../backend/server/indexer.ts");
  const {address} = sandbox;
  const project = {...sandbox,firstBlock:"10"};
  const hash = n => toHex(BigInt(n),{size:32});
  let generation = 0n, tip=19n;
  const block = number => hash(number + generation * 1000000n);
  const awardId = hash(808);
  const log = (number,n) => ({address,transactionHash:hash(n),logIndex:1,blockNumber:number,blockHash:block(number),
    removed:false,data:hash(1),topics:encodeEventTopics({abi:escrow.abi,eventName:"Finalized",args:{id:1n,operation:3,awardId}})});
  const rpc = {
    getBlockNumber: async()=> tip, getChainId:async()=>97,
    getBlock:async({blockNumber})=>({number:blockNumber,hash:block(blockNumber)}),
    getLogs:async({address:vault,fromBlock,toBlock})=>{
      assert.equal(vault,address);
      assert.ok(toBlock-fromBlock<4500n && toBlock<=tip-2n);
      const paid = log(12n,generation?102:101);
      return [paid,paid,{...log(13n,201),removed:true},{...log(15n,202),address:zeroAddress},
        log(tip-1n,301),log(8n,302)];
    },
  };
  const all = async () => (await db.query("SELECT tx_hash FROM chain_events WHERE vault=$1",[address])).rows.map(r=>r.tx_hash);
  const payments = async () => (await db.query("SELECT tx_hash FROM program_receipts WHERE vault=$1 AND paid_award=$2",
    [address,awardId])).rows.map(r=>r.tx_hash);
  await assert.rejects(indexProgram(project,1,{...rpc,getChainId:async()=>56}));
  const first=await indexProgram(project,1,rpc);
  assert.deepEqual(first,{head:17n,through:17n,inserted:1,rebuilt:false});
  assert.deepEqual(await all(),[hash(101)]);
  assert.deepEqual(await payments(),[hash(101)]);
  assert.equal((await indexProgram(project,1,rpc)).inserted,0);
  tip = 21n;
  await assert.rejects(indexProgram(project,1,{...rpc,getLogs:async()=>{throw new Error("Paused");}}));
  await assert.rejects(indexProgram(project,1,{...rpc,getLogs:async()=>[{...log(18n,102),blockHash:zeroHash}]}));
  assert.deepEqual(await payments(),[hash(101)]);
  await db.query("INSERT INTO program_receipts(vault,tx_hash,block_number,block_hash) VALUES($1,$2,18,$3)",
    [address,hash(404),block(18n)]);
  await assert.rejects(indexProgram(project,1,{...rpc,getLogs:async()=>[]}),/missing a confirmed receipt/);
  assert.equal((await db.query("SELECT count(*) FROM program_receipts")).rows[0].count,"2");
  assert.equal((await db.query("SELECT block_number FROM index_checkpoints")).rows[0].block_number,"17");
  generation++;
  const replaced = await indexProgram(project,1,rpc);
  assert.equal(replaced.rebuilt,true);
  assert.deepEqual(await payments(),[hash(102)]);
  assert.deepEqual(await all(),[hash(102)]);
  tip = 10000n;
  const resumed = await indexProgram(project,1,rpc);
  assert.equal(resumed.through,4519n);
  assert.equal((await indexProgram(project,2,rpc)).through,9998n);
  tip=18n;
  await assert.rejects(indexProgram(project,1,rpc));
  assert.deepEqual(await payments(),[hash(102)]);
});
