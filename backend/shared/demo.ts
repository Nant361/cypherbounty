import { zeroHash, type Hex } from "viem";
import relay from "@chain/deployments/bsc-release.json";
import sandbox from "@chain/deployments/bsc-web.json";

function proof(source: typeof relay | typeof sandbox, hash: string, label: string, operation: 1 | 2 | 3 | 4, outcome: 0 | 1) {
  return {
    label, hash: hash as Hex, address: source.vault as Hex, operation, outcome,
    awardId: operation === 2 || operation === 3 ? source.awardId as Hex : zeroHash,
  };
}

// Public finalizations only. The guide never submits a hash or arbitrary RPC query.
const v2 = relay.transactions, v1 = sandbox.transactions;
export const examples = [
  {
    title: "Relay V2", address: relay.vault,
    receipts: [
      proof(relay, v2.finalizeTopUp, "Top-up confirmed", 1, 1),
      proof(relay, v2.finalizeReserve, "Reward reserved", 2, 1),
      proof(relay, v2.finalizeClaim, "Claim paid", 3, 1),
      proof(relay, v2.finalizeRefund, "Refund confirmed", 4, 1),
    ],
  },
  {
    title: "Sandbox V1", address: sandbox.vault,
    receipts: [
      proof(sandbox, v1.finalizeOverBudget, "Reservation declined", 2, 0),
      proof(sandbox, v1.finalizeReserve, "Revision reserved", 2, 1),
      proof(sandbox, v1.finalizeClaim, "Claim paid", 3, 1),
    ],
  },
];
export const receipts = examples.flatMap(example => example.receipts);
export type Proof = typeof receipts[number];
export type ReceiptResult = { hash: Hex; block?: string; state: "verified" | "unavailable" | "mismatch" };
