import { createPublicClient, http, isAddressEqual, parseEventLogs, zeroHash,
  type Address, type Hex, type Log } from "viem";
import { bscTestnet } from "viem/chains";
import { escrowAt, type Activity, type Project } from "@shared/program";
import { decodeActivity, recentActivity } from "./chain";
import { db, transaction } from "./db";

// A different provider from the interactive client. Some public endpoints retain only recent logs.
const archive = createPublicClient({
  chain: bscTestnet, cacheTime: 0,
  transport: http(process.env.CIPHERBOUNTY_LOG_RPC || "https://bsc-prebsc-dataseed.bnbchain.org",
    { retryCount: 0, timeout: 6500 }),
});
type Checkpoint = { block_number: string; block_hash: Hex };
type Pointer = { tx_hash: Hex; block_number: string; block_hash: Hex | null; paid_award: Hex | null };
type Indexed = Activity & { blockHash: Hex; paidAward: Hex | null };
type Progress = { through: bigint; head: bigint; inserted: number; rebuilt: boolean };

function parseRange(address: Address, logs: Log[], start: bigint, end: bigint) {
  const entries = new Map<string,Indexed>();
  const abi = escrowAt(address).abi;
  for (const log of logs) {
    if (log.removed || !isAddressEqual(log.address,address) || !log.transactionHash ||
        log.blockNumber === null || log.blockNumber < start || log.blockNumber > end) continue;
    const [publicRow] = decodeActivity(address,[log],start,end);
    if (!publicRow) continue;
    if (!log.blockHash || log.blockHash === zeroHash) throw new Error("Missing event block identity");
    const [payment] = parseEventLogs({abi,logs:[log],eventName:"Finalized",strict:true});
    const paidAward = payment?.args.operation === 3 && payment.args.outcome === 1 ? payment.args.awardId : null;
    if (paidAward === zeroHash) throw new Error("Missing reward reference");
    const key = publicRow.hash + ":" + publicRow.logIndex;
    const value = { ...publicRow,blockHash:log.blockHash,paidAward };
    const prior = entries.get(key);
    if (prior && JSON.stringify(prior) !== JSON.stringify(value)) throw new Error("Conflicting event");
    entries.set(key,value);
  }
  return [...entries.values()];
}

async function blockHash(rpc: typeof archive, number: bigint) {
  const block = await rpc.getBlock({blockNumber:number});
  if (block.number !== number || !block.hash || block.hash === zeroHash) throw new Error("Unconfirmed block");
  return block.hash;
}

// One checkpoint covers every preceding range. A replaced tip invalidates the projection
// for this vault only. No program policy, private record, or onchain state is changed.
export async function indexProgram(project: Project, batches = 1, rpc = archive): Promise<Progress> {
  const { address } = project;
  const [network,tip] = await Promise.all([rpc.getChainId(),rpc.getBlockNumber()]);
  const head = tip-2n;
  const first = BigInt(project.firstBlock);
  if (network !== 97 || head < first || !Number.isSafeInteger(batches) || batches < 1) {
    throw new Error("Invalid log source or range");
  }
  let inserted = 0, rebuilt = false, through = first-1n;
  for (let i=0;i<batches;i++) {
    const previous = (await db.query<Checkpoint>(
      "SELECT block_number,block_hash FROM index_checkpoints WHERE vault=$1",[address])).rows[0];
    const last = previous ? BigInt(previous.block_number) : first-1n;
    if (last > head) throw new Error("Log provider behind checkpoint");
    const reorg = previous && await blockHash(rpc,last) !== previous.block_hash;
    if (!reorg && last === head) return { through:head,head,inserted,rebuilt };
    const start = reorg ? first : last+1n;
    const end = start+4499n < head ? start+4499n : head;
    const endHash = await blockHash(rpc,end);
    const logs = await rpc.getLogs({address,fromBlock:start,toBlock:end});
    const entries = parseRange(address,logs,start,end);
    const byTx = new Map(entries.map(event => [event.hash, event]));
    const canonical = new Map<string,Hex>();
    for (const event of entries) {
      if (!canonical.has(event.block)) canonical.set(event.block,await blockHash(rpc,BigInt(event.block)));
      if (canonical.get(event.block) !== event.blockHash) throw new Error("Noncanonical event");
    }
    // A pruned or truncated log response must not erase a previously verified receipt.
    // Re-check its block if it is absent and only discard it on a confirmed reorg.
    const range = [address,String(start),String(end)];
    const pointers = await db.query<Pointer>(
      "SELECT * FROM program_receipts WHERE vault=$1 AND block_number BETWEEN $2 AND $3", range);
    for (const pointer of pointers.rows) {
      if (!byTx.has(pointer.tx_hash) && !canonical.has(pointer.block_number)) {
        canonical.set(pointer.block_number,await blockHash(rpc,BigInt(pointer.block_number)));
      }
    }
    if (await blockHash(rpc,end) !== endHash ||
        (previous && !reorg && await blockHash(rpc,last) !== previous.block_hash)) {
      throw new Error("Chain changed while reading logs");
    }
    // Network I/O is complete before taking the short database lock.
    await transaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,97))",[address]);
      const actual = (await client.query<Checkpoint>(
        "SELECT block_number,block_hash FROM index_checkpoints WHERE vault=$1",[address])).rows[0];
      if (actual?.block_hash !== previous?.block_hash || actual?.block_number !== previous?.block_number) {
        throw new Error("Another sync advanced this checkpoint");
      }
      const removed = await client.query<Pointer>(
        "DELETE FROM program_receipts WHERE vault=$1 AND block_number BETWEEN $2 AND $3 RETURNING *",range);
      for (const pointer of removed.rows) {
        const known = canonical.get(pointer.block_number);
        if (known && pointer.block_hash && known !== pointer.block_hash) continue;
        const event = byTx.get(pointer.tx_hash);
        if (!event || event.block !== pointer.block_number || event.paidAward !== pointer.paid_award) {
          throw new Error("Log range missing a confirmed receipt");
        }
      }
      if (reorg) {
        await client.query("DELETE FROM chain_events WHERE vault=$1",[address]);
        await client.query("DELETE FROM program_receipts WHERE vault=$1",[address]);
        rebuilt = true;
      }
      for (const event of entries) {
        const added = await client.query(
          `INSERT INTO chain_events(vault,tx_hash,log_index,block_number,block_hash,action,outcome,paid_award)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (chain_id,tx_hash,log_index) DO NOTHING`,
          [address,event.hash,event.logIndex,event.block,event.blockHash,event.action,event.outcome,event.paidAward]);
        inserted += added.rowCount ?? 0;
      }
      await client.query(
        `INSERT INTO program_receipts(vault,tx_hash,block_number,paid_award,block_hash)
         SELECT vault,tx_hash,block_number,paid_award,block_hash FROM chain_events
         WHERE vault=$1 AND block_number BETWEEN $2 AND $3 ON CONFLICT DO NOTHING`,
        [address,String(start),String(end)]);
      await client.query(
        `INSERT INTO index_checkpoints(vault,block_number,block_hash) VALUES($1,$2,$3)
         ON CONFLICT(vault) DO UPDATE SET block_number=excluded.block_number,block_hash=excluded.block_hash`,
        [address,String(end),endHash]);
    });
    through = end;
    if (end === head) break;
  }
  return { through,head,inserted,rebuilt };
}

const pending = new Map<Address,Promise<Progress>>();
const pageSize = 20;
export async function indexedActivity(project: Project,page: number) {
  let sync = pending.get(project.address);
  if (!sync) {
    sync = indexProgram(project).finally(()=>pending.delete(project.address));
    pending.set(project.address,sync);
  }
  const result = await sync.catch(()=>null);
  const incomplete = !result || result.through < result.head;
  const stored = await db.query<Activity>(
    `SELECT tx_hash AS hash,block_number AS block,log_index AS "logIndex",action,outcome
     FROM chain_events WHERE vault=$1 ORDER BY block_number DESC,log_index DESC LIMIT $2 OFFSET $3`,
    [project.address,pageSize+1,pageSize*page]).catch(()=>null);
  if (!page && (incomplete || !stored)) {
    const recent = await recentActivity(project).catch(()=>null);
    if (!recent && !stored?.rowCount) throw new Error("Activity unavailable");
    const distinct = new Map<string,Activity>();
    for (const row of [...(stored?.rows ?? []),...(recent?.entries ?? [])]) distinct.set(row.hash+":"+row.logIndex,row);
    const entries = [...distinct.values()].sort((a,b)=>Number(b.block)-Number(a.block)||b.logIndex-a.logIndex);
    return { entries:entries.slice(0,pageSize),partial:true,more:false };
  }
  if (!stored) throw new Error("Index unavailable");
  return {entries:stored.rows.slice(0,pageSize),more:stored.rows.length>pageSize,partial:incomplete};
}
