import { readKey } from "openpgp";
import { verifyMessage, type Address } from "viem";
import { approvalStatement, sandbox, type KeyRecord, type Project } from "@shared/program";
import { db } from "./db";
import { parseEnvelope } from "./envelope";
import { Problem } from "./request";

export async function registered(vault: Address, wallet: Address): Promise<KeyRecord | null> {
  return (await db.query(
    `SELECT k.wallet, k.fingerprint, k.armor, k.signature, p.approval_signature AS approval
     FROM report_keys k LEFT JOIN programs p ON k.vault=p.vault AND k.fingerprint=p.approved_fingerprint
       AND k.wallet=coalesce(p.active_triager,p.policy->>'triager')
     WHERE k.vault=$1 AND k.wallet=$2`,
    [vault, wallet])).rows[0] ?? null;
}

export async function sealedFor(ciphertext: string, project: Project, sender: Address, receiver: Address,
  checkApproval = false) {
  const [author, recipient] = await Promise.all([
    registered(project.address, sender), registered(project.address, receiver),
  ]);
  if (!author || !recipient || sender === receiver) throw new Problem(409, "Both parties need separate report keys.");
  if (checkApproval && project.address !== sandbox.address && (recipient.wallet !== project.triager ||
    !recipient.approval || !await verifyMessage({
      address: project.owner, message: approvalStatement(project, recipient.fingerprint), signature: recipient.approval,
    }))) throw new Problem(409, "The sponsor must first approve the current triager key.");
  const envelope = await parseEnvelope(ciphertext);
  if (!envelope) throw new Problem(400, "Expected a sealed message.");
  const ids = await Promise.all([author, recipient].map(async record => {
    const key = await readKey({ armoredKey: record.armor });
    return (await key.getEncryptionKey()).getKeyID().toHex();
  }));
  if (ids[0] === ids[1] || ids.some(id => !envelope.recipients.includes(id))) {
    throw new Problem(400, "Check both encryption recipients.");
  }
  return envelope.ciphertext;
}
