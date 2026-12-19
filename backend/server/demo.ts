import { isAddressEqual, parseEventLogs } from "viem";
import { createReceiptReader } from "@chain/src/history";
import { programEscrowAbi } from "@chain/src/abiV2";
import { chain } from "@shared/network";
import { receipts, type Proof, type ReceiptResult } from "@shared/demo";

export function demoReader(rpc = chain, read = createReceiptReader()) {
  let pending: Promise<ReceiptResult[]> | undefined;
  async function check(item: Proof, head: bigint): Promise<ReceiptResult> {
    const { hash, address, operation, outcome, awardId } = item;
    const mismatch = { hash, state: "mismatch" } as const;
    try {
      const receipt = await read(hash);
      if (receipt.transactionHash !== hash || receipt.status !== "success" ||
        !receipt.to || !isAddressEqual(receipt.to, address)) return mismatch;
      if (receipt.blockNumber + 2n > head) return { hash, state: "unavailable" };
      const logs = receipt.logs.filter(log => isAddressEqual(log.address, address));
      const events = parseEventLogs({ abi: programEscrowAbi, eventName: "Finalized", logs, strict: true });
      const event = events[0];
      if (events.length !== 1 || event.removed || event.transactionHash !== hash || event.logIndex === null ||
        event.blockHash !== receipt.blockHash || event.blockNumber !== receipt.blockNumber ||
        event.args.operation !== operation || event.args.awardId !== awardId || event.args.outcome !== outcome) {
        return mismatch;
      }
      const block = await rpc.getBlock({ blockNumber: receipt.blockNumber });
      if (!block.hash || block.hash !== receipt.blockHash || block.number !== receipt.blockNumber) return mismatch;
      return { hash, state: "verified", block: String(receipt.blockNumber) };
    } catch {
      return { hash, state: "unavailable" };
    }
  }

  async function query() {
    const [id, head] = await Promise.all([rpc.getChainId(), rpc.getBlockNumber()]);
    if (id !== 97) throw new Error("Unexpected network");
    return Promise.all(receipts.map(item => check(item, head)));
  }
  return () => pending ??= query().finally(() => { pending = undefined; });
}

export const checkDemo = demoReader();
