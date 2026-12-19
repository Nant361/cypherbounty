// Read-only. No demo accounts, permits or SDK secrets required.
import { readFileSync } from "node:fs";
import {
  createPublicClient, encodeDeployData, formatEther, http, isAddressEqual, keccak256,
  parseEventLogs, toHex, zeroHash, type Address, type Hex, type TransactionReceipt,
} from "viem";
import { bscTestnet as chain } from "viem/chains";
import { programEscrowAbi as abi } from "../packages/chain/src/abi.ts";
import { createReceiptReader, publicNodeUrl } from "../packages/chain/src/history.ts";

function check(condition: unknown, label: string): asserts condition {
  if (!condition) throw new Error("Demo verification failed: " + label);
}
const file = new URL("../packages/chain/deployments/bsc-testnet.json", import.meta.url);
const demo: {
  chainId: number; vault: Address; awardId: Hex; creationHash: Hex; runtimeHash: Hex; token: Address;
  accounts: Record<"sponsor" | "triager" | "recipient", Address>; transactions: Record<string, Hex>;
} = JSON.parse(readFileSync(file, "utf8"));
const { vault: address, awardId, token, accounts: { sponsor, triager, recipient } } = demo;
const rpc = createPublicClient({ chain, transport: http(publicNodeUrl) });
const readReceipt = createReceiptReader();
check(demo.chainId === 97 && await rpc.getChainId() === 97, "network");
const artifact = new URL("../contracts/out/ProgramEscrow.sol/ProgramEscrow.json", import.meta.url);
const bytecode = JSON.parse(readFileSync(artifact, "utf8")).bytecode.object as Hex;
const creation = encodeDeployData({
  abi, bytecode, args: [token, triager, 100_000_000n, 172800, keccak256(toHex("demo-policy-v1"))],
});
const [tx, code] = await Promise.all([
  rpc.getTransaction({ hash: demo.transactions.deploy }), rpc.getCode({ address }),
]);
check(tx.input === creation && keccak256(creation) === demo.creationHash, "constructor or local build");
check(code && keccak256(code) === demo.runtimeHash, "runtime bytecode");
const receipts: Record<string, TransactionReceipt> = {};
let gasCost = 0n;
for (const [name, hash] of Object.entries(demo.transactions)) {
  const receipt = await readReceipt(hash);
  const signer = name === "authorize" ? triager : name === "claim" ? recipient : sponsor;
  check(receipt.status === "success" && isAddressEqual(receipt.from, signer), name);
  gasCost += receipt.gasUsed * receipt.effectiveGasPrice;
  receipts[name] = receipt;
  console.log(name, "block", String(receipt.blockNumber), hash);
}
const deployed = receipts.deploy.contractAddress;
check(deployed && isAddressEqual(deployed, address), "escrow address");
const logs = (key: string) => receipts[key].logs.filter(log => isAddressEqual(log.address, address));
const authorized = parseEventLogs({ abi, logs: logs("authorize"), eventName: "AwardAuthorized" });
check(authorized.length === 1 && authorized[0].args.awardId === awardId &&
  isAddressEqual(authorized[0].args.recipient, recipient), "recipient authorization");
for (const [op, name] of [[1, "Fund"], [2, "Reserve"], [3, "Claim"]] as const) {
  const requests = parseEventLogs({ abi, logs: logs(name.toLowerCase()), eventName: "Requested" });
  const events = parseEventLogs({ abi, logs: logs("finalize" + name), eventName: "Finalized" });
  check(requests.length === 1 && events.length === 1, name + " events");
  const request = requests[0].args;
  const done = events[0].args;
  check(request.operation === op && request.awardId === (op === 1 ? zeroHash : awardId) &&
    request.result !== zeroHash && request.id === done.id && done.operation === op &&
    done.awardId === request.awardId && done.outcome === 1, name + " outcome");
}
const vault = { address, abi } as const;
const [owner, reviewer, asset, beneficiary, status, pending] = await Promise.all([
  rpc.readContract({ ...vault, functionName: "owner" }),
  rpc.readContract({ ...vault, functionName: "triager" }),
  rpc.readContract({ ...vault, functionName: "token" }),
  rpc.readContract({ ...vault, functionName: "recipientOf", args: [awardId] }),
  rpc.readContract({ ...vault, functionName: "statusOf", args: [awardId] }),
  rpc.readContract({ ...vault, functionName: "pendingId" }),
]);
check(isAddressEqual(owner, sponsor) && isAddressEqual(reviewer, triager) && isAddressEqual(asset, token) &&
  isAddressEqual(beneficiary, recipient), "roles and token");
check(status === 6, "Paid status");
console.log("Paid. Current pending ID:", String(pending), "Total demo gas:", formatEther(gasCost), "tBNB");
