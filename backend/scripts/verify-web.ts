// Public receipts and events only. A private Zama permit is required to read amounts.
import { readFileSync } from "node:fs";
import {
  createPublicClient, decodeFunctionData, formatEther, http, isAddressEqual, keccak256,
  parseEventLogs, zeroHash, type Address, type Hex,
} from "viem";
import { bscTestnet } from "viem/chains";
import { programEscrowAbi as abi } from "../packages/chain/src/abi.ts";
import { createReceiptReader, dataSeedUrl } from "../packages/chain/src/history.ts";

function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw new Error("Web verification failed: " + label);
}

const steps = ["authorize", "reserveOverBudget", "finalizeOverBudget", "reserve",
  "finalizeReserve", "claim", "finalizeClaim"] as const;
function load(file: string) {
  const url = new URL("../packages/chain/deployments/" + file, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}
const deployed: {
  chainId: number; vault: Address; runtimeHash: Hex; awardId: Hex;
  accounts: Record<"sponsor" | "triager" | "recipient", Address>;
} = load("bsc-testnet.json");
const receiptSet: {
  chainId: number; vault: Address; awardId: Hex; transactions: Record<typeof steps[number], Hex>;
} = load("bsc-web.json");
const { vault: address, accounts: { sponsor, triager, recipient } } = deployed;
const { awardId, transactions } = receiptSet;
const rpc = createPublicClient({
  chain: bscTestnet, transport: http(dataSeedUrl),
});
const readReceipt = createReceiptReader();
check(await rpc.getChainId() === 97 && deployed.chainId === 97 && receiptSet.chainId === 97, "chain");
check(isAddressEqual(receiptSet.vault, address) && awardId !== deployed.awardId && awardId !== zeroHash, "deployment");
const code = await rpc.getCode({ address });
check(code && keccak256(code) === deployed.runtimeHash, "runtime");
check(new Set(steps.map(name => transactions[name])).size === steps.length, "unique transaction hashes");

let total = 0n;
let lastBlock = 0n;
let lastId = 0n;
for (const [i, name] of steps.entries()) {
  const hash = transactions[name];
  const [receipt, tx] = await Promise.all([readReceipt(hash), rpc.getTransaction({ hash })]);
  const who = i === 0 ? triager : i >= 5 ? recipient : sponsor;
  check(receipt.status === "success" && receipt.transactionHash === hash &&
    isAddressEqual(receipt.from, who) && receipt.to && isAddressEqual(receipt.to, address) &&
    tx.value === 0n && tx.chainId === 97 && tx.blockHash === receipt.blockHash, "receipt " + name);
  check(receipt.blockNumber > lastBlock, "order " + name);
  lastBlock = receipt.blockNumber;
  const call = decodeFunctionData({ abi, data: tx.input });
  const logs = receipt.logs.filter(log => isAddressEqual(log.address, address));
  if (i === 0) {
    const events = parseEventLogs({ abi, logs, eventName: "AwardAuthorized" });
    check(call.functionName === "authorizeAward" && events.length === 1 && events[0].args.awardId === awardId &&
      isAddressEqual(events[0].args.recipient, recipient), "authorization");
  } else if (i % 2 === 1) {
    const events = parseEventLogs({ abi, logs, eventName: "Requested" });
    check(call.functionName === (i === 5 ? "claim" : "reserve") && events.length === 1, "request " + name);
    const event = events[0].args;
    check(event.awardId === awardId && event.operation === (i === 5 ? 3 : 2) &&
      event.result !== zeroHash && event.id > lastId, "operation " + name);
    lastId = event.id;
  } else {
    const events = parseEventLogs({ abi, logs, eventName: "Finalized" });
    check(call.functionName === "finalize" && events.length === 1, "finalization " + name);
    const event = events[0].args;
    check(event.id === lastId && event.awardId === awardId && event.operation === (i === 6 ? 3 : 2) &&
      event.outcome === (i === 2 ? 0 : 1), "outcome " + name);
  }
  total += receipt.gasUsed * receipt.effectiveGasPrice;
  console.log(name, String(lastBlock), hash);
}
const contract = { abi, address, args: [awardId] } as const;
const [status, account, head] = await Promise.all([
  rpc.readContract({ ...contract, functionName: "statusOf" }),
  rpc.readContract({ ...contract, functionName: "recipientOf" }),
  rpc.getBlockNumber(),
]);
check(head >= lastBlock + 2n && status === 6 && isAddressEqual(account, recipient), "paid");
check(total <= 2_000_000_000_000_000n, "fee cap");
console.log("Declined, revised, paid. Gas:", formatEther(total), "tBNB");
