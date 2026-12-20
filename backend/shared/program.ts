import { formatUnits, getAddress, keccak256, toHex, type Address, type Hex, parseAbi, verifyMessage } from "viem";
import deployment from "@chain/deployments/bsc-testnet.json";
import { programEscrowAbi } from "@chain/src/abiV2";

export const escrowAt = (address: Address) => ({ address, abi: programEscrowAbi } as const);
export const escrow = escrowAt(getAddress(deployment.vault));
export const token = getAddress(deployment.token);
export const owner = getAddress(deployment.accounts.sponsor);
export const triager = getAddress(deployment.accounts.triager);
export const runtimeHash = deployment.runtimeHash;
export const tokenAbi = parseAbi([
  "function isOperator(address holder,address spender) view returns (bool)",
  "function setOperator(address spender,uint48 until)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
]);
export const explorer = "https://testnet.bscscan.com";
export const title = "CipherBounty Sandbox";
export const short = (id: string) => id.slice(0,6) + "…" + id.slice(-4);
export const display = (value: bigint) => formatUnits(value, 6);
export const days = (seconds: number) => seconds === 300 ? "5 minutes (demo)" :
  seconds === 86400 ? "1 day" : seconds / 86400 + " days";
export type Policy = {
  version?: 2;
  title: string; description: string; scope: string[]; rules: string;
  triager: Address; cap: string; settlement: number;
};
export type Project = Policy & {
  address: Address; owner: Address; firstBlock: string; policyHash: Hex; runtimeHash: Hex; deployHash: Hex;
  keyApproved?: boolean;
  initialTriager?: Address; triagerEpoch?: number; nominee?: Address;
};
export const sandbox: Project = {
  address: escrow.address, owner, triager, title, cap: "100", settlement: 172800,
  description: "A testnet program for private reports and encrypted rewards on BNB Smart Chain.",
  scope: ["ProgramEscrow.sol", "Reward workflow"], rules: "Use synthetic reports and test tokens only.",
  firstBlock: "149399569", policyHash: keccak256(toHex("demo-policy-v1")),
  runtimeHash: runtimeHash as Hex, deployHash: deployment.transactions.deploy as Hex,
};
export function programPath(project: Project, page = "") {
  if (page && project.address === sandbox.address) return "/" + page;
  return "/programs/" + project.address + (page ? "/" + page : "");
}
export function programApi(project: Project, path = "program") {
  if (project.address === sandbox.address) return path;
  return "programs/" + project.address + (path === "program" ? "" : "/" + path);
}
export const phases = ["Draft", "Open", "Intake closed", "Settled"] as const;
export const statuses = ["Awaiting authorization", "Eligible", "Reserving", "Needs revision",
  "Reserved", "Paying", "Paid", "Reconcile"] as const;
export const operations = ["None", "Deposit", "Reservation", "Claim", "Refund"] as const;
export type Activity = { hash: Hex; block: string; logIndex: number; action: string; outcome: string };
export type Program = {
  project?: Project;
  phase: typeof phases[number]; block: string; cap: string; settlement: number; refundAfter: number;
  keyRegistered?: boolean; keyApproved?: boolean;
  pending: null | { id: string; operation: string; award: Hex }; timestamp: number;
};
export function reviewOpen(program: Program) {
  return program.phase === "Open" ||
    (program.phase === "Intake closed" && program.timestamp < program.refundAfter);
}
export type Award = { id: Hex; state: typeof statuses[number]; recipient: Address };
export type KeyRecord = { wallet: Address; armor: string; fingerprint: string; signature: Hex; approval?: Hex };
export type Registry = { own: KeyRecord | null; reviewer: KeyRecord | null; sponsor?: KeyRecord };
export type Review = "Submitted" | "In review" | "Accepted" | "Rejected" | "Duplicate" | "Remediated" | "Closed";
export const accepted = (state: Review) => ["Accepted", "Remediated", "Closed"].includes(state);
export type Consent = { awardId: Hex; nonce: string; deadline: number; signature: Hex };
export type DashboardReport = {
  id: string; state: Review; consentDeadline: number; needsHandoff: boolean; awardId?: Hex;
};
export type DashboardGroup = { project: Project; reports: DashboardReport[] | null };
export type Report = {
  id: string; author: Address; created: string; state: Review; authorKey?: KeyRecord;
  ciphertext?: string; consent?: Consent; consentDeadline?: number; awardId: Hex; paymentHash?: Hex;
  needsHandoff?: boolean; revision?: number;
};
export const keyStatement = (account: Address, fingerprint: string, vault = escrow.address) => [
  "Register my CipherBounty report encryption key.", "BSC Testnet (97)",
  "Escrow " + vault, "Account " + account, "Fingerprint " + fingerprint,
].join("\n");
export const approvalStatement = (project: Project, fingerprint: string, ownerLabel: "Customer" | "Sponsor" = "Customer") => [
  "Approve this triager key for CipherBounty reports.", "BSC Testnet (97)",
  "Escrow " + project.address, ownerLabel + " " + project.owner,
  "Triager " + project.triager, "Fingerprint " + fingerprint,
  ...(project.version === 2 ? ["Triager epoch " + project.triagerEpoch] : []),
].join("\n");

// Stored approvals predate the Customer label. New approvals always use the current statement.
export async function verifyStoredKeyApproval(project: Project, fingerprint: string, signature: Hex) {
  const signed = { address: project.owner, signature };
  return await verifyMessage({ ...signed, message: approvalStatement(project, fingerprint) }) ||
    await verifyMessage({ ...signed, message: approvalStatement(project, fingerprint, "Sponsor") });
}
