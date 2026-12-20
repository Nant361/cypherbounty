import { isAddressEqual, parseEventLogs, zeroHash, type Address, type Hex } from "viem";
import { z } from "zod";
import { createReceiptReader } from "@chain/src/history";
import { chain } from "@shared/network";
import { escrowAt, type Project } from "@shared/program";
import { decodeActivity } from "./chain";
import { db } from "./db";
import { json, Problem, rateLimit, requireRole, type LoginRole } from "./request";

const readers = { rpc: chain, receipt: createReceiptReader() };

// Record a public pointer, never a wallet-supplied outcome, award ID or amount.
export async function indexReceipt(project: Project, hash: Hex, sender: Address, source = readers, role?: LoginRole) {
  const { rpc } = source;
  const [receipt, head, chainId] = await Promise.all([
    source.receipt(hash), rpc.getBlockNumber(), rpc.getChainId(),
  ]);
  const { address } = project;
  const { blockNumber } = receipt;
  if (chainId !== 97 || receipt.status !== "success" || receipt.transactionHash !== hash ||
      !receipt.to || !isAddressEqual(receipt.to, address) || !isAddressEqual(sender, receipt.from) ||
      blockNumber < BigInt(project.firstBlock)) throw new Problem(422, "Unexpected escrow transaction.");
  if (head < blockNumber + 2n || (await rpc.getBlock({ blockNumber })).hash !== receipt.blockHash) {
    throw new Problem(409, "Waiting for three confirmations on BSC Testnet.");
  }
  const logs = receipt.logs.filter(log => log.transactionHash === hash && log.blockHash === receipt.blockHash &&
    log.blockNumber === blockNumber && !log.removed && isAddressEqual(log.address, address));
  const events = decodeActivity(address, logs, blockNumber, blockNumber);
  if (events.length !== 1) throw new Problem(422, "Expected one confirmed escrow operation.");
  const event = parseEventLogs({ abi: escrowAt(address).abi, logs, strict: true })
    .find(log => log.logIndex === events[0].logIndex);
  if (!event) throw new Problem(422, "Missing escrow event.");
  // The authenticated endpoint uses the confirmed event, never a client-supplied action.
  // Anyone may finalize a pending operation. Offline indexing has no interactive session.
  if (role && event.eventName !== "Finalized") {
    switch (event.eventName) {
      case "AwardAuthorized":
      case "TriagerChanged": requireRole(role, "triager"); break;
      case "TriagerNominated":
      case "IntakeClosed": requireRole(role, "customer"); break;
      case "ReputationRecorded": requireRole(role, "researcher"); break;
      default: throw new Problem(422, "Unexpected escrow operation.");
    }
  }
  const award = event.eventName === "Finalized" && event.args.operation === 3 && event.args.outcome === 1
    ? event.args.awardId : null;
  if (award === zeroHash) throw new Problem(422, "Missing payment reference.");
  const values = [address, hash, blockNumber.toString(), award, receipt.blockHash];
  // Concurrent retries can race on either unique index. Both must resolve to
  // the very same confirmed event before we acknowledge a duplicate.
  const result = await db.query(
    `INSERT INTO program_receipts(vault,tx_hash,block_number,paid_award,block_hash)
     VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, values);
  if (!result.rowCount) {
    const same = await db.query(
      `SELECT 1 FROM program_receipts WHERE vault=$1 AND tx_hash=$2 AND block_number=$3
       AND paid_award IS NOT DISTINCT FROM $4 AND (block_hash IS NULL OR block_hash=$5)`, values);
    if (!same.rowCount) throw new Problem(409, "A different receipt is recorded for this payment.");
  }
}

export async function recordReceipt(wallet: Address, data: unknown, project: Project, role: LoginRole) {
  const { hash } = z.strictObject({ hash: z.string().regex(/^0x[0-9a-f]{64}$/) }).parse(data);
  await rateLimit(wallet, "receipt");
  await indexReceipt(project, hash as Hex, wallet, readers, role);
  return json({ hash });
}
