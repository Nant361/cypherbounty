// No wallet or Zama permit. --seed imports verified public metadata and event
// pointers into the configured registry without reproducing any report or key.
import assert from "node:assert/strict";
import { createPublicClient, decodeFunctionData, formatEther, getAddress, http, keccak256,
  parseEventLogs, zeroHash } from "viem";
import { bscTestnet } from "viem/chains";
import { assets, usdc } from "./bsc-demo.ts";
import { createReceiptReader, dataSeedUrl } from "../packages/chain/src/history.ts";
import lab from "../packages/chain/deployments/bsc-lab.json" with { type: "json" };
import original from "../packages/chain/deployments/bsc-testnet.json" with { type: "json" };
import { deploymentData } from "../shared/deployment.ts";
import { policySchema } from "../shared/policy.ts";
import { chain } from "../shared/network.ts";
import { escrowAt, sandbox, token } from "../shared/program.ts";
import { storeVerifiedProgram, verifyDeployment } from "../server/programs.ts";
import { indexReceipt } from "../server/receipts.ts";
import { db } from "../server/db.ts";

const seed = process.argv[2] === "--seed";
assert.deepEqual(process.argv.slice(2), seed ? ["--seed"] : []);
const { owner, vault, awardId, transactions } = lab;
const { triager, recipient } = original.accounts;
const policy = policySchema(owner).parse(lab.policy);
const escrow = escrowAt(vault);
assert.equal(lab.chainId, 97);
assert.equal(lab.token, token);
assert.equal(owner, original.accounts.sponsor);
assert.equal(policy.triager, triager);
assert.notEqual(vault, sandbox.address);
assert.notEqual(awardId, zeroHash);
assert.equal(keccak256(deploymentData(owner, policy)), lab.creationHash);
const project = await verifyDeployment(owner, policy, transactions.deploy);
for (const key of ["firstBlock", "policyHash", "runtimeHash"]) assert.equal(project[key], lab[key], key);
assert.equal(project.address, vault);

const readReceipt = createReceiptReader();
const archive = createPublicClient({ chain: bscTestnet, transport: http(dataSeedUrl) });
const steps = ["deploy","mint","approve","wrap","operator","fund","revoke","finalizeFund",
  "authorize","reserve","finalizeReserve","claim","finalizeClaim"];
assert.deepEqual(Object.keys(transactions).sort(), [...steps].sort());
assert.equal(new Set(Object.values(transactions)).size, steps.length);
const sender = name => name === "authorize" ? triager : ["claim","finalizeClaim"].includes(name) ? recipient : owner;
let fee = 0n, lastBlock = 0n, request = 0n;
const operations = { fund:1, reserve:2, claim:3, finalizeFund:1, finalizeReserve:2, finalizeClaim:3 };

for (const name of steps) {
  const hash = transactions[name];
  const [receipt, tx] = await Promise.all([
    readReceipt(hash), archive.getTransaction({ hash }).catch(() => chain.getTransaction({ hash })),
  ]);
  assert.equal(receipt.transactionHash, hash);
  assert.equal(tx.hash, hash);
  assert.equal(receipt.status, "success");
  assert.equal(receipt.blockHash, tx.blockHash);
  assert.equal(receipt.blockNumber, tx.blockNumber);
  assert.equal(tx.chainId, 97);
  assert.equal(tx.value, 0n);
  assert.equal(getAddress(receipt.from), sender(name));
  assert.equal(getAddress(tx.from), sender(name));
  assert.ok(receipt.blockNumber > lastBlock, "Step order " + name);
  lastBlock = receipt.blockNumber;
  fee += receipt.gasUsed * receipt.effectiveGasPrice;
  console.log(name, String(lastBlock), hash);
  if (name === "deploy") continue;
  const target = ["mint","approve"].includes(name) ? usdc : ["wrap","operator","revoke"].includes(name) ? token : vault;
  assert.equal(getAddress(receipt.to), target);
  assert.equal(getAddress(tx.to), target);
  const { functionName, args } = decodeFunctionData({ abi: target === vault ? escrow.abi : assets, data:tx.input });
  if (target !== vault) {
    if (name === "operator" || name === "revoke") {
      assert.equal(functionName, "setOperator");
      assert.equal(args[0], vault);
      assert.equal(args[1] === 0, name === "revoke");
    } else {
      assert.equal(functionName, name);
      assert.equal(args[0], name === "approve" ? token : owner);
      assert.equal(args[1], 5_000_000n);
    }
    continue;
  }
  const logs = receipt.logs.filter(log => getAddress(log.address) === vault && !log.removed &&
    log.transactionHash === hash && log.blockHash === tx.blockHash);
  const events = parseEventLogs({ abi:escrow.abi, logs, strict:true });
  const finalizing = name.startsWith("finalize");
  assert.equal(events.length, finalizing ? 2 : 1);
  if (finalizing) assert.equal(events[0].eventName, "PublicDecryptionVerified");
  const event = events.at(-1);
  if (name === "authorize") {
    assert.equal(functionName, "authorizeAward");
    assert.equal(event.eventName, "AwardAuthorized");
    assert.equal(event.args.recipient, recipient);
    assert.equal(event.args.awardId, awardId);
    continue;
  }
  const operation = operations[name];
  assert.equal(event.args.operation, operation);
  assert.equal(event.args.awardId, operation === 1 ? zeroHash : awardId);
  if (finalizing) {
    assert.equal(functionName, "finalize");
    assert.equal(event.eventName, "Finalized");
    assert.equal(event.args.id, request);
    assert.equal(event.args.outcome, 1);
  } else {
    assert.equal(functionName, name);
    assert.equal(event.eventName, "Requested");
    assert.notEqual(event.args.result, zeroHash);
    assert.ok(event.args.id > request);
    request = event.args.id;
  }
}
const [status, account, head] = await Promise.all([
  chain.readContract({ ...escrow, functionName:"statusOf", args:[awardId] }),
  chain.readContract({ ...escrow, functionName:"recipientOf", args:[awardId] }),
  chain.getBlockNumber(),
]);
assert.equal(status, 6);
assert.equal(account, recipient);
assert.ok(head >= lastBlock + 2n && fee <= 2_000_000_000_000_000n);
console.log("Lab paid.", steps.length, "transactions.", formatEther(fee), "tBNB in fees. Amounts require private verification.");

if (seed) {
  try {
    await storeVerifiedProgram(project);
    for (const step of ["finalizeFund","authorize","finalizeReserve","finalizeClaim"]) {
      await indexReceipt(project, transactions[step], sender(step));
    }
    console.log("Registered public Lab metadata and four receipt pointers.");
  } finally { await db.end(); }
}
