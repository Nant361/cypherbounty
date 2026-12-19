// Public, chain-97-only verification. No private report IDs, signers, or decryption permits.
import assert from "node:assert/strict";
import { createPublicClient, decodeFunctionData, getAddress, http, keccak256, parseEther,
  parseEventLogs, zeroAddress, zeroHash } from "viem";
import { bscTestnet } from "viem/chains";
import { createReceiptReader, dataSeedUrl } from "../packages/chain/src/history.ts";
import release from "../packages/chain/deployments/bsc-release.json" with { type: "json" };
import sandbox from "../packages/chain/deployments/bsc-testnet.json" with { type: "json" };
import lab from "../packages/chain/deployments/bsc-lab.json" with { type: "json" };
import { deploymentData } from "../shared/deployment.ts";
import { chain } from "../shared/network.ts";
import { policySchema } from "../shared/policy.ts";
import { escrowAt, token } from "../shared/program.ts";
import { storeVerifiedProgram, verifyDeployment } from "../server/programs.ts";
import { indexProgram } from "../server/indexer.ts";
import { db } from "../server/db.ts";
import { assets, usdc } from "./bsc-demo.ts";

const seed = process.argv[2] === "--seed";
assert.deepEqual(process.argv.slice(2),seed ? ["--seed"] : []);
const { vault, owner, recipient, replacement, transactions, awardId } = release;
const policy = policySchema(owner).parse(release.policy);
const steps = ["deploy","mint","approve","wrap","operator","fund","finalizeFund","topUp","revoke","finalizeTopUp",
  "gas","nominate","accept","authorize","reserve","finalizeReserve","claim","finalizeClaim","reputation","close",
  "refund","finalizeRefund"];
assert.deepEqual(Object.keys(transactions).sort(),[...steps].sort());
assert.equal(new Set(Object.values(transactions)).size,steps.length);
assert.match(release.contractCommit,/^[0-9a-f]{40}$/);
assert.equal(release.abiVersion,2);
assert.equal(release.chainId,97);
assert.equal(release.token,token);
assert.equal(policy.version,2);
assert.equal(policy.settlement,300);
assert.equal(policy.triager,sandbox.accounts.triager);
assert.equal(owner,sandbox.accounts.sponsor);
assert.equal(recipient,sandbox.accounts.recipient);
assert.equal(new Set([vault,lab.vault,sandbox.vault,token,usdc,owner,recipient,replacement,policy.triager,zeroAddress]).size,10);
assert.ok(awardId !== zeroHash);
assert.equal(keccak256(deploymentData(owner,policy)),release.creationHash);
const project = await verifyDeployment(owner,policy,transactions.deploy);
for (const field of ["policyHash","runtimeHash","firstBlock"]) assert.equal(project[field],release[field]);
assert.equal(project.address,vault);
assert.equal(project.triager,replacement);
assert.equal(project.triagerEpoch,2);
assert.equal(project.nominee,undefined);
const read = createReceiptReader();
const source = createPublicClient({chain:bscTestnet,transport:http(dataSeedUrl,{retryCount:0,timeout:10000})});
const escrow = escrowAt(vault);
const contract = {...escrow};
const sender = step => ["accept","authorize"].includes(step) ? replacement :
  ["claim","finalizeClaim","reputation"].includes(step) ? recipient : owner;
const methods = { operator:"setOperator",revoke:"setOperator",topUp:"fund",nominate:"nominateTriager",
  accept:"acceptTriage",authorize:"authorizeAward",reputation:"recordReputation",close:"closeIntake",refund:"refundAvailable" };
const operations = {fund:1,topUp:1,reserve:2,claim:3,refund:4};
const finals = { finalizeFund:"fund",finalizeTopUp:"topUp",finalizeReserve:"reserve",finalizeClaim:"claim",finalizeRefund:"refund" };
const inputs = new Set();
let lastBlock = 0n, gas = 0n, next = 0n, unlock = 0n;
let requested;
const results = [];
// Bound concurrency on shared archive providers.
for (let start=0;start<steps.length;start+=3) {
  results.push(...await Promise.all(steps.slice(start,start+3).map(async step=>{
    const hash = transactions[step];
    const [receipt,tx] = await Promise.all([read(hash), source.getTransaction({hash}).catch(()=>chain.getTransaction({hash}))]);
    const block = await chain.getBlock({blockNumber:receipt.blockNumber});
    return {step,hash,receipt,tx,block};
  })));
}
for (const {step,hash,receipt,tx,block} of results) {
  assert.equal(tx.hash,hash);
  assert.equal(receipt.transactionHash,hash);
  assert.equal(tx.chainId,97);
  assert.equal(receipt.status,"success");
  assert.equal(tx.blockHash,block.hash);
  assert.equal(receipt.blockHash,block.hash);
  assert.equal(receipt.blockNumber,tx.blockNumber);
  assert.equal(block.number,tx.blockNumber);
  assert.ok(block.number>lastBlock,step);
  lastBlock=block.number;
  gas+=receipt.gasUsed*receipt.effectiveGasPrice;
  assert.equal(getAddress(tx.from),sender(step));
  assert.equal(getAddress(receipt.from),sender(step));
  console.log(step,String(block.number),hash);
  if (step==="gas") {
    assert.equal(getAddress(tx.to),replacement);
    assert.equal(tx.value,parseEther(release.allocationTbnb));
    assert.ok(tx.value<=parseEther("0.0006"));
    assert.equal(tx.input,"0x");
    continue;
  }
  assert.equal(tx.value,0n);
  if (step==="deploy") continue; // Full creation and immutables verified above.
  const target = ["mint","approve"].includes(step) ? usdc : ["wrap","operator","revoke"].includes(step) ? token : vault;
  assert.equal(getAddress(receipt.to),target);
  assert.equal(getAddress(tx.to),target);
  const {functionName,args} = decodeFunctionData({abi:target===vault?escrow.abi:assets,data:tx.input});
  assert.equal(functionName,finals[step] ? "finalize" : methods[step] ?? step);
  if (target!==vault) {
    if (step==="operator" || step==="revoke") {
      assert.equal(args[0],vault);
      if (step==="revoke") assert.equal(args[1],0);
      else assert.ok(args[1]>Number(block.timestamp) && args[1]<=Number(block.timestamp)+1800);
    } else {
      assert.equal(args[0],step==="approve"?token:owner);
      assert.equal(args[1],5000000n);
    }
    continue;
  }
  const logs=receipt.logs.filter(log=>getAddress(log.address)===vault && log.transactionHash===hash &&
    !log.removed && log.blockHash===block.hash && log.blockNumber===block.number);
  const events=parseEventLogs({abi:escrow.abi,logs,strict:true});
  const event=events.at(-1);
  assert.ok(event);
  if (step==="nominate") {
    assert.equal(event.eventName,"TriagerNominated");
    assert.equal(event.args.nominee,replacement);
    assert.equal(args[0],replacement);
  } else if (step==="accept") {
    assert.equal(event.eventName,"TriagerChanged");
    assert.equal(event.args.previous,policy.triager);
    assert.equal(event.args.current,replacement);
    assert.equal(event.args.epoch,2n);
  } else if (step==="authorize" || step==="reputation") {
    assert.equal(event.eventName,step==="authorize"?"AwardAuthorized":"ReputationRecorded");
    assert.equal(event.args.awardId,awardId);
    assert.equal(event.args.recipient,recipient);
    assert.equal(args[0],awardId);
  } else if (step==="close") {
    assert.equal(event.eventName,"IntakeClosed");
    unlock=block.timestamp+BigInt(policy.settlement);
    assert.equal(event.args.refundAfter,unlock);
  } else if (finals[step]) {
    assert.equal(requested,finals[step]);
    assert.equal(events[0].eventName,"PublicDecryptionVerified");
    assert.equal(event.eventName,"Finalized");
    assert.equal(args[0],next);
    assert.equal(args[1],1);
    assert.equal(event.args.outcome,1);
    assert.equal(event.args.operation,operations[requested]);
    assert.equal(event.args.id,next);
    assert.equal(event.args.awardId,["reserve","claim"].includes(requested)?awardId:zeroHash);
    requested=undefined;
  } else {
    assert.equal(requested,undefined);
    requested=step;
    assert.equal(event.eventName,"Requested");
    assert.equal(event.args.operation,operations[step]);
    assert.equal(event.args.awardId,["reserve","claim"].includes(step)?awardId:zeroHash);
    assert.equal(event.args.id,++next);
    assert.notEqual(event.args.result,zeroHash);
    if (step==="refund") assert.ok(unlock>0n && block.timestamp>=unlock);
    if (["fund","topUp","reserve"].includes(step)) {
      const input=args[step==="reserve"?1:0];
      assert.notEqual(input,zeroHash);
      assert.ok(!inputs.has(input));
      inputs.add(input);
    }
  }
}
assert.equal(requested,undefined);
assert.equal(next,5n);
assert.ok(gas<=parseEther("0.003"));
assert.equal(gas,parseEther(release.gasTbnb));
assert.ok(await chain.getBlockNumber()>=lastBlock+2n);
const readField=(functionName,args=[])=>chain.readContract({...contract,functionName,args});
const [phase,pending,recipientOf,status,recorded,total,isOperator] = await Promise.all([
  readField("phase"),readField("pendingId"),readField("recipientOf",[awardId]),readField("statusOf",[awardId]),
  readField("reputationRecorded",[awardId]),readField("reputation",[recipient]),
  chain.readContract({address:token,abi:assets,functionName:"isOperator",args:[owner,vault]}),
]);
assert.deepEqual([phase,pending,recipientOf,status,recorded,isOperator],[3,0n,recipient,6,true,false]);
assert.notEqual(total,zeroHash);
console.log("Relay verified. Paid, opt-in recorded, settled. Gas",release.gasTbnb,"tBNB. Amounts require private decryption.");
if (seed) {
  try {
    await storeVerifiedProgram(project);
    const progress=await indexProgram(project,16);
    console.log("Public metadata and events through block",String(progress.through));
  } finally { await db.end(); }
}
