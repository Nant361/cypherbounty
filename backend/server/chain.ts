import { isAddressEqual, keccak256, parseEventLogs, type Address, type Hex, type Log } from "viem";
import { createReceiptReader } from "@chain/src/history";
import { chain } from "@shared/network";
import { display, escrowAt, operations, phases, sandbox, token,
  type Activity, type Program, type Project } from "@shared/program";
import manifest from "@chain/deployments/bsc-testnet.json";
import web from "@chain/deployments/bsc-web.json";
import { db } from "./db";

export async function snapshot(project = sandbox, rpc = chain): Promise<Program> {
  const escrow = escrowAt(project.address);
  const block = await rpc.getBlock({ blockTag: "latest" });
  const [chainId, code, values] = await Promise.all([
    rpc.getChainId(), rpc.getCode({ address: escrow.address, blockNumber: block.number }),
    rpc.multicall({
      blockNumber: block.number, allowFailure: false,
      contracts: [
        { ...escrow, functionName: "owner" }, { ...escrow, functionName: "triager" },
        { ...escrow, functionName: "token" }, { ...escrow, functionName: "phase" },
        { ...escrow, functionName: "maxReward" }, { ...escrow, functionName: "settlementWindow" },
        { ...escrow, functionName: "refundAfter" }, { ...escrow, functionName: "pendingId" },
        { ...escrow, functionName: "pendingOperation" }, { ...escrow, functionName: "pendingAward" },
        { ...escrow, functionName: "policyHash" },
      ],
    }),
  ]);
  const [sponsor, assigned, asset, phase, limit, window, refund, pending, op, award, policy] = values;
  if (chainId !== 97 || !code || keccak256(code) !== project.runtimeHash || !isAddressEqual(sponsor, project.owner) ||
      !isAddressEqual(assigned, project.triager) || !isAddressEqual(asset, token) || !phases[phase] || !operations[op] ||
      policy !== project.policyHash || display(limit) !== project.cap || window !== project.settlement ||
      Boolean(pending) !== Boolean(op)) {
    throw new Error("Unexpected program");
  }
  return {
    block: block.number.toString(), timestamp: Number(block.timestamp), phase: phases[phase], cap: display(limit),
    settlement: window, refundAfter: Number(refund), keyApproved: project.keyApproved,
    pending: pending ? { id: pending.toString(), operation: operations[op], award } : null,
  };
}

// Only expose readiness. The signed key material stays on authenticated routes.
export async function publicSnapshot(project: Project): Promise<Program> {
  const state = await snapshot(project);
  if (state.phase !== "Open") return state;
  const result = await db.query(
    "SELECT 1 FROM report_keys WHERE vault=$1 AND wallet=$2", [project.address, project.triager]);
  return { ...state, keyRegistered: !!result.rowCount };
}

const demo = manifest.transactions;
const browser = web.transactions;
const demoHashes = [
  demo.authorize, demo.finalizeFund, demo.finalizeReserve, demo.finalizeClaim,
  browser.authorize, browser.finalizeOverBudget, browser.finalizeReserve, browser.finalizeClaim,
] as Hex[];

export function decodeActivity(address: Address, logs: Log[], from: bigint, to: bigint): Activity[] {
  const escrow = escrowAt(address);
  const entries: Activity[] = [];
  for (const log of parseEventLogs({ abi: escrow.abi, logs, strict: true })) {
    if (log.removed || !isAddressEqual(log.address, escrow.address) || !log.transactionHash ||
      log.logIndex === null || !log.blockNumber || log.blockNumber < from || log.blockNumber > to) continue;
    const details = { hash: log.transactionHash, block: String(log.blockNumber), logIndex: log.logIndex };
    if (log.eventName === "Finalized") {
      const { operation, outcome } = log.args;
      if (!operation || !operations[operation] || outcome > 2) continue;
      entries.push({ ...details, action: operations[operation],
        outcome: outcome === 0 ? "Declined" : outcome === 2 ? "Partial" : operation === 3 ? "Paid" : "Confirmed" });
    } else {
      const labels: Record<string, string> = { AwardAuthorized: "Authorization", IntakeClosed: "Intake closed",
        TriagerNominated: "Triager nomination", TriagerChanged: "Triager changed", ReputationRecorded: "Reputation recorded" };
      if (labels[log.eventName]) entries.push({ ...details, action: labels[log.eventName], outcome: "Confirmed" });
    }
  }
  return entries;
}

type Feed = { entries: Activity[]; partial: boolean };

export function createActivityReader(rpc = chain, readReceipt = createReceiptReader(), project = sandbox,
  pinned: readonly Hex[] = project.address === sandbox.address ? demoHashes : []) {
  const firstBlock = BigInt(project.firstBlock);
  // Remember only verified events for this escrow and its latest receipt pointers.
  const history = new Map<Hex, { entries: Activity[]; expires: number }>();
  let inFlight: Promise<Feed> | undefined;

  async function historicalEvents(hash: Hex, head: bigint) {
    const cached = history.get(hash);
    if (cached && cached.expires > Date.now() && BigInt(cached.entries[0].block) <= head) return cached.entries;
    const receipt = await readReceipt(hash);
    if (receipt.status !== "success" || receipt.transactionHash !== hash || !receipt.to ||
      !isAddressEqual(receipt.to, project.address) || receipt.blockNumber < firstBlock ||
      receipt.blockNumber > head) throw new Error("Invalid receipt");
    const entries = decodeActivity(project.address, receipt.logs, receipt.blockNumber, receipt.blockNumber)
      .filter(event => event.hash === hash);
    if (!entries.length) throw new Error("Missing escrow event");
    history.set(hash, { entries, expires: Date.now() + 300_000 });
    return entries;
  }

  async function load(saved: readonly Hex[]): Promise<Feed> {
    const hashes = [...new Set([...pinned, ...saved])];
    for (const hash of history.keys()) if (!hashes.includes(hash)) history.delete(hash);
    const head = await rpc.getBlockNumber() - 3n;
    if (head < firstBlock) throw new Error("Chain head is behind deployment");
    const from = head - firstBlock >= 4500n ? head - 4499n : firstBlock;
    // A rate-limited log range must not suppress receipts, or vice versa.
    const range = rpc.getLogs({ address: project.address, fromBlock: from, toBlock: head })
      .then(logs => decodeActivity(project.address, logs, from, head));
    const [recent, ...historyResults] = await Promise.allSettled([
      range, ...hashes.map(hash => historicalEvents(hash, head)),
    ]);
    const events = new Map<string, Activity>();
    for (const result of [...historyResults, recent]) {
      if (result.status !== "fulfilled") continue;
      for (const event of result.value) events.set(event.hash + ":" + event.logIndex, event);
    }
    const entries = [...events.values()].sort((a,b) =>
      Number(b.block) - Number(a.block) || b.logIndex - a.logIndex);
    const present = new Set(entries.map(event => event.hash));
    const partial = recent.status === "rejected" || hashes.some(hash => !present.has(hash));
    if (!entries.length && partial) throw new Error("Activity unavailable");
    return { entries: entries.slice(0, 20), partial };
  }

  return (saved: readonly Hex[] = []) => inFlight ??= load(saved).finally(() => { inFlight = undefined; });
}

const sandboxActivity = createActivityReader();
const feeds = new Map<Address, ReturnType<typeof createActivityReader>>();
export async function recentActivity(project: Project = sandbox) {
  const saved = await db.query<{ tx_hash: Hex }>(
    "SELECT tx_hash FROM program_receipts WHERE vault=$1 ORDER BY block_number DESC LIMIT 20",
    [project.address]).catch(() => null);
  const pointers = saved?.rows.map(row => row.tx_hash) ?? [];
  let reader = project.address === sandbox.address ? sandboxActivity : feeds.get(project.address);
  if (!reader) {
    if (feeds.size >= 32) feeds.delete(feeds.keys().next().value!);
    reader = createActivityReader(chain, undefined, project);
    feeds.set(project.address, reader);
  }
  const feed = await reader(pointers);
  return saved ? feed : { ...feed, partial: true };
}
