import { createPublicClient, getAddress, getContractAddress, http, isAddress, isAddressEqual,
  keccak256, zeroAddress, type Address, type Hex } from "viem";
import { bscTestnet } from "viem/chains";
import { z } from "zod";
import { createReceiptReader, dataSeedUrl } from "@chain/src/history";
import { deploymentData } from "@shared/deployment";
import { chain } from "@shared/network";
import { policyHash, policySchema } from "@shared/policy";
import { escrowAt, sandbox, type Policy, type Project } from "@shared/program";
import { snapshot } from "./chain";
import { db } from "./db";
import { json, Problem, rateLimit } from "./request";

const columns = `vault, sponsor, policy, policy_hash, deployment_hash, first_block, runtime_hash,
  active_triager, nominee, triager_epoch, role_block, (approved_fingerprint IS NOT NULL) AS key_approved`;
type Row = {
  vault: Address; sponsor: Address; policy: unknown; policy_hash: Hex;
  key_approved: boolean;
  active_triager: Address | null; nominee: Address | null; triager_epoch: string; role_block: string;
  deployment_hash: Hex; first_block: string; runtime_hash: Hex;
};

function fromRow(row: Row): Project {
  const owner = getAddress(row.sponsor);
  const policy = policySchema(owner).parse(row.policy);
  if (policyHash(owner, policy) !== row.policy_hash) throw new Problem(503, "Program policy does not match the registry.");
  return { ...policy, address: getAddress(row.vault), owner, runtimeHash: row.runtime_hash, keyApproved: row.key_approved,
    ...(policy.version === 2 ? { initialTriager: policy.triager, triager: row.active_triager ?? policy.triager,
      triagerEpoch: Number(row.triager_epoch), nominee: row.nominee ?? undefined } : {}),
    policyHash: row.policy_hash, firstBlock: row.first_block, deployHash: row.deployment_hash };
}

// Private routes require the same assignment at the head and at three confirmations.
// During rotation, neither wallet should get a stale inbox from a lagging RPC.
export async function confirmedRoles(project: Project, rpc = chain) {
  const escrow = escrowAt(project.address);
  const block = await rpc.getBlockNumber({ cacheTime: 0 });
  if (block < BigInt(project.firstBlock) + 2n) throw new Problem(409, "Waiting for deployment confirmations.");
  const at = (blockNumber: bigint) => rpc.multicall({
    blockNumber, allowFailure: false,
    contracts: [
      { ...escrow, functionName: "initialTriager" }, { ...escrow, functionName: "triager" },
      { ...escrow, functionName: "triagerEpoch" }, { ...escrow, functionName: "nominatedTriager" },
    ],
  });
  const [chainId, code, latest, confirmed] = await Promise.all([
    rpc.getChainId(), rpc.getCode({ address: project.address, blockNumber: block }), at(block), at(block - 2n),
  ]);
  const [initial, triager, epoch, nominee] = confirmed;
  if (chainId !== 97 || !code || keccak256(code) !== project.runtimeHash ||
    initial !== (project.initialTriager ?? project.triager) || epoch < 1n || epoch > BigInt(Number.MAX_SAFE_INTEGER) ||
    triager === zeroAddress || triager === project.owner || latest.some((v,i) => v !== confirmed[i])) {
    throw new Problem(409, "Cannot confirm the current triager. Refresh after three confirmations.");
  }
  return { block, triager, triagerEpoch: Number(epoch), nominee: nominee === zeroAddress ? undefined : nominee };
}

export async function syncRoles(project: Project, rpc = chain) {
  if (project.version !== 2) return project;
  const roles = await confirmedRoles(project, rpc);
  const result = await db.query<Row>(
    `UPDATE programs SET active_triager=$2, triager_epoch=$3, nominee=$4, role_block=greatest(role_block,$5),
      approved_fingerprint=CASE WHEN triager_epoch=$3 AND coalesce(active_triager,policy->>'triager')=$2 THEN approved_fingerprint END,
      approval_signature=CASE WHEN triager_epoch=$3 AND coalesce(active_triager,policy->>'triager')=$2 THEN approval_signature END
     WHERE vault=$1 AND triager_epoch <= $3 AND
       (role_block <= $5 OR (triager_epoch=$3 AND active_triager=$2 AND nominee IS NOT DISTINCT FROM $4))
     RETURNING ` + columns,
    [project.address, roles.triager, roles.triagerEpoch, roles.nominee ?? null, String(roles.block)]);
  if (!result.rowCount) throw new Problem(409, "The triager has changed. Refresh this program.");
  return fromRow(result.rows[0]);
}

export async function listPrograms() {
  const result = await db.query<Row>("SELECT " + columns + " FROM programs ORDER BY created_at DESC, vault");
  return [sandbox, ...result.rows.map(fromRow)];
}

export async function getProgram(address: string, verifyRole = true): Promise<Project> {
  if (!isAddress(address)) throw new Problem(404, "Unknown program.");
  const vault = getAddress(address);
  if (vault === sandbox.address) return sandbox;
  const result = await db.query<Row>("SELECT " + columns + " FROM programs WHERE vault=$1", [vault]);
  if (!result.rowCount) throw new Problem(404, "Unknown program.");
  const project = fromRow(result.rows[0]);
  return verifyRole ? syncRoles(project) : project;
}

const readReceipt = createReceiptReader();
const archive = createPublicClient({ chain: bscTestnet, transport: http(dataSeedUrl, { timeout: 5000, retryCount: 0 }) });
const readers = {
  rpc: chain,
  receipt: readReceipt,
  transaction: (hash: Hex) => chain.getTransaction({ hash }).catch(() => archive.getTransaction({ hash })),
};

export async function verifyDeployment(owner: Address, policy: Policy, hash: Hex, source = readers): Promise<Project> {
  const { rpc } = source;
  const [receipt, tx, head] = await Promise.all([
    source.receipt(hash), source.transaction(hash), rpc.getBlockNumber(),
  ]);
  if (receipt.status !== "success" || receipt.transactionHash !== hash || tx.hash !== hash ||
      tx.to !== null || receipt.to !== null || !receipt.contractAddress || tx.value !== 0n ||
      !isAddressEqual(receipt.from, owner) || !isAddressEqual(tx.from, owner) ||
      tx.blockHash !== receipt.blockHash || tx.blockNumber !== receipt.blockNumber ||
      (tx.chainId !== undefined && tx.chainId !== 97) ||
      !isAddressEqual(receipt.contractAddress, getContractAddress({ from: owner, nonce: BigInt(tx.nonce) })) ||
      tx.input !== deploymentData(owner, policy)) {
    throw new Problem(422, "Deployment does not match this customer, escrow build or program policy.");
  }
  const address = getAddress(receipt.contractAddress);
  if (address === sandbox.address || address === policy.triager) throw new Problem(422, "Invalid escrow address.");
  if (head < receipt.blockNumber + 2n) throw new Problem(409, "Waiting for three confirmations. Check again shortly.");
  const [block, code] = await Promise.all([
    rpc.getBlock({ blockNumber: receipt.blockNumber }), rpc.getCode({ address }),
  ]);
  if (block.hash !== receipt.blockHash || !code || code === "0x") {
    throw new Problem(409, "Deployment is not on the current chain. Check again shortly.");
  }
  const project: Project = { ...policy, address, owner, policyHash: policyHash(owner, policy),
    deployHash: hash, firstBlock: receipt.blockNumber.toString(), runtimeHash: keccak256(code), keyApproved: false };
  if (policy.version === 2) {
    const { triager, triagerEpoch, nominee } = await confirmedRoles(project, rpc);
    Object.assign(project, { initialTriager: policy.triager, triager, triagerEpoch, nominee });
  }
  await snapshot(project, rpc);
  return project;
}

export async function registerProgram(owner: Address, data: unknown, verify = verifyDeployment) {
  const { policy, hash } = z.strictObject({
    policy: policySchema(owner),
    hash: z.string().regex(/^0x[0-9a-f]{64}$/).transform(v => v as Hex),
  }).parse(data);
  await rateLimit(owner, "deploy");
  return storeVerifiedProgram(await verify(owner, policy, hash));
}

// Both the signed-in route and the local demo import run verifyDeployment first.
export async function storeVerifiedProgram(project: Project) {
  const { owner, deployHash: hash, title, description, scope, rules, cap, settlement, triager } = project;
  const policy = { title, description, scope, rules, cap, settlement, triager: project.initialTriager ?? triager,
    version: project.version };
  if (policyHash(owner, policy) !== project.policyHash) throw new Problem(409, "Policy mismatch.");
  const inserted = await db.query(
    `INSERT INTO programs(vault,sponsor,policy,policy_hash,deployment_hash,first_block,runtime_hash,active_triager,triager_epoch,nominee)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
    [project.address, owner, policy, project.policyHash, hash, project.firstBlock, project.runtimeHash,
      triager, project.triagerEpoch ?? 1, project.nominee ?? null]);
  if (!inserted.rowCount) {
    const stored = await getProgram(project.address);
    if (stored.owner !== owner || stored.deployHash !== hash || stored.policyHash !== project.policyHash ||
        stored.runtimeHash !== project.runtimeHash) throw new Problem(409, "Conflicting program registration.");
    return json(stored);
  }
  return json(project, 201);
}
