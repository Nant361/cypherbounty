import { readKey } from "openpgp";
import { maxEnvelope } from "./envelope";
import { registered, sealedFor } from "./keys";
import { z } from "zod";
import { zeroHash, verifyMessage, verifyTypedData, type Address, type Hex } from "viem";
import { awardConsentTypedData } from "@chain/src/input";
import { chain } from "@shared/network";
import { approvalStatement, escrowAt, keyStatement, reviewOpen, sandbox, type Project } from "@shared/program";
import { snapshot } from "./chain";
import { db } from "./db";
import { authorizedCase } from "./lifecycle";
import { json, Problem, rateLimit, requireRole, signature, type LoginRole } from "./request";

const consent = z.strictObject({
  awardId: z.string().regex(/^0x[0-9a-f]{64}$/).refine(v => v !== zeroHash).transform(v => v as Hex),
  nonce: z.string().regex(/^[1-9][0-9]{0,77}$/).refine(v => BigInt(v) < 2n ** 256n),
  deadline: z.number().int().positive(), signature,
});
const report = z.strictObject({
  id: z.uuid(), consent, ciphertext: z.string().max(maxEnvelope).startsWith("-----BEGIN PGP MESSAGE-----"),
});

export async function keysFor(wallet: Address, project = sandbox, role?: LoginRole) {
  const { address, triager } = project;
  if (role) {
    // Preserve access to a researcher's own report after a triager rotation.
    if (role === "researcher" && wallet === triager) {
      const authored = await db.query("SELECT 1 FROM reports WHERE vault=$1 AND author=$2 LIMIT 1", [address, wallet]);
      if (!authored.rowCount) throw new Problem(403, "Use Triager to view the program keys.");
    } else {
      requireRole(role, wallet === project.owner ? "customer" : wallet === triager ? "triager" : "researcher");
    }
  }
  const [own, reviewer] = await Promise.all([registered(address, wallet), registered(address, triager)]);
  const sponsor = wallet === triager && role !== "researcher" ? await registered(address, project.owner) : null;
  return json({ own, reviewer, ...(sponsor ? { sponsor } : {}) });
}

export async function register(wallet: Address, data: unknown, project = sandbox) {
  const vault = project.address;
  const input = z.strictObject({
    armor: z.string().max(12_000).startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----"), signature,
  }).parse(data);
  const key = await readKey({ armoredKey: input.armor }).catch(() => null);
  if (!key || key.isPrivate() || !await key.getEncryptionKey().catch(() => null)) {
    throw new Problem(400, "Invalid report key.");
  }
  const fingerprint = key.getFingerprint();
  if (!await verifyMessage({ address: wallet, message: keyStatement(wallet, fingerprint, vault), signature: input.signature })) {
    throw new Problem(403, "The wallet did not confirm this key.");
  }
  const recorded = await db.query(
    "INSERT INTO report_keys(vault,wallet,fingerprint,armor,signature) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    [vault, wallet, fingerprint, key.armor(), input.signature]);
  if (!recorded.rowCount && (await registered(vault, wallet))?.fingerprint !== fingerprint) {
    throw new Problem(409, "A different key is already registered. Restore the original backup.");
  }
  return keysFor(wallet, project);
}

export async function approveKey(wallet: Address, data: unknown, project: Project) {
  if (project.owner !== wallet || project.address === sandbox.address) {
    throw new Problem(403, "Only the customer can approve a new program’s triager key.");
  }
  const input = z.strictObject({ fingerprint: z.string().regex(/^[0-9a-f]{40,64}$/), signature }).parse(data);
  const reviewer = await registered(project.address, project.triager);
  if (!reviewer || reviewer.fingerprint !== input.fingerprint || !await verifyMessage({
    address: wallet, message: approvalStatement(project, input.fingerprint), signature: input.signature,
  })) throw new Problem(403, "Check the assigned triager and fingerprint.");
  const approved = await db.query(
    `WITH approval AS (
       UPDATE programs SET approved_fingerprint=$2, approval_signature=$3 WHERE vault=$1 AND sponsor=$4
       AND coalesce(active_triager,policy->>'triager')=$5 AND triager_epoch=$6
       AND (approved_fingerprint IS NULL OR approved_fingerprint=$2) RETURNING vault,triager_epoch)
     INSERT INTO triager_approvals(vault,epoch,triager,fingerprint,signature)
       SELECT vault,triager_epoch,$5,$2,$3 FROM approval
       ON CONFLICT (vault,epoch) DO UPDATE SET signature=excluded.signature
       WHERE triager_approvals.fingerprint=excluded.fingerprint AND triager_approvals.triager=excluded.triager`,
    [project.address, input.fingerprint, input.signature, wallet, project.triager, project.triagerEpoch ?? 1]);
  if (!approved.rowCount) throw new Problem(409, "The registered key has changed.");
  return keysFor(wallet, project);
}

async function verifyConsent(account: Address, input: z.infer<typeof consent>, vault: Address, rpc = chain) {
  const escrow = escrowAt(vault);
  const { nonce, awardId, deadline, signature } = input;
  const now = Math.floor(Date.now() / 1000);
  if (deadline <= now || deadline > now + 31 * 86400 || !await verifyTypedData({
    ...awardConsentTypedData(vault, { recipient: account, awardId, nonce: BigInt(nonce), deadline: BigInt(deadline) }),
    address: account, signature,
  })) throw new Problem(403, "Invalid or expired reward consent.");
  const [used, status] = await Promise.all([
    rpc.readContract({ ...escrow, functionName: "nonceUsed", args: [account, BigInt(nonce)] }),
    rpc.readContract({ ...escrow, functionName: "statusOf", args: [awardId] }),
  ]);
  if (used || status !== 0) throw new Problem(409, "This consent has already been used.");
}

export async function submit(wallet: Address, data: unknown, project = sandbox, rpc = chain) {
  const { owner, triager, address: vault } = project;
  if (wallet === owner || wallet === triager || wallet === project.nominee) {
    throw new Problem(403, "Use a separate researcher wallet.");
  }
  const { id, ciphertext, consent: signed } = report.parse(data);
  await rateLimit(wallet, "submit");
  const sealed = await sealedFor(ciphertext, project, wallet, triager, true);
  const sameSubmission = () => db.query(
    `SELECT 1 FROM reports WHERE id=$1 AND vault=$2 AND author=$3 AND award_id=$4 AND
        consent_nonce=$5 AND deadline=$6 AND signature=$7 AND ciphertext=$8`,
    [id, vault, wallet, signed.awardId, signed.nonce, signed.deadline, signed.signature, sealed]);
  if ((await sameSubmission()).rowCount) return json({ id });
  await verifyConsent(wallet, signed, vault, rpc);
  if ((await snapshot(project, rpc)).phase !== "Open") throw new Problem(409, "Report intake is closed.");
  const result = await db.query(
    `WITH created AS (
      INSERT INTO reports(id,vault,author,triager,ciphertext,award_id,consent_nonce,deadline,signature,review_epoch)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10 WHERE $11 OR EXISTS (
        SELECT 1 FROM programs WHERE vault=$2 AND triager_epoch=$10 AND active_triager=$4 AND approved_fingerprint IS NOT NULL)
      ON CONFLICT DO NOTHING RETURNING id,revision,state,author)
     INSERT INTO report_events(report_id,revision,state,actor,kind)
     SELECT id,revision,state,author,'state' FROM created`,
    [id, vault, wallet, triager, sealed, signed.awardId, signed.nonce, signed.deadline, signed.signature,
      project.triagerEpoch ?? 1, project.version !== 2]);
  if (!result.rowCount) {
    if ((await sameSubmission()).rowCount) return json({ id });
    throw new Problem(409, "Report or consent already submitted. Check My reports.");
  }
  return json({ id }, 201);
}

export async function reports(wallet: Address, view: string | null, project = sandbox, reportId?: string) {
  const { owner, triager, address: vault } = project;
  const inbox = view === "inbox", funding = view === "funding";
  if ((inbox && wallet !== triager) || (funding && wallet !== owner)) {
    throw new Problem(403, "This wallet cannot access that workspace.");
  }
  if (funding || view === "rewards") {
    const result = await db.query(
      `SELECT r.id, r.author, r.created_at as created, r.state, r.award_id AS "awardId", p.tx_hash AS "paymentHash"
       ${funding ? "" : ', r.deadline::double precision AS "consentDeadline"'}
       FROM reports r LEFT JOIN program_receipts p ON p.vault=r.vault AND p.paid_award=r.award_id
       WHERE r.vault=$1 AND r.state IN ('Accepted','Remediated','Closed') AND ($2::text IS NULL OR r.author=$2)
       ORDER BY r.created_at DESC`, [vault, funding ? null : wallet]);
    return json(result.rows.map(({ paymentHash, ...row }) => paymentHash ? { ...row, paymentHash } : row));
  }
  const result = await db.query(
    `SELECT r.id, r.author, r.created_at AS created, r.state, r.revision, r.award_id AS "awardId",
       (r.triager<>$3 OR r.review_epoch<>$4) AS "needsHandoff",
       CASE WHEN $5::uuid IS NOT NULL THEN r.ciphertext END AS ciphertext,
       json_build_object('wallet',k.wallet,'fingerprint',k.fingerprint,'armor',k.armor,'signature',k.signature) AS "authorKey",
       json_build_object('awardId',r.award_id,'nonce',r.consent_nonce,'deadline',r.deadline,'signature',r.signature) AS consent
     FROM reports r JOIN report_keys k ON k.wallet=r.author AND k.vault=r.vault
     WHERE r.vault=$1 AND ${inbox ? "r.triager=$2 AND r.review_epoch=$4 AND r.author<>$2" : "r.author=$2"}
       AND ($5::uuid IS NULL OR r.id=$5) ORDER BY r.created_at DESC`,
    [vault, wallet, triager, project.triagerEpoch ?? 1, reportId ? z.uuid().parse(reportId) : null]);
  if (reportId) {
    if (!result.rowCount) throw new Problem(404, "Report unavailable.");
    return json(result.rows[0]);
  }
  return json(result.rows);
}

export async function updateReport(wallet: Address, reportId: string, action: string, data: unknown, project = sandbox, rpc = chain) {
  const { triager, address: vault } = project;
  const id = z.uuid().parse(reportId);
  if (action === "decision") {
    if (wallet !== triager) throw new Problem(403, "Only the assigned triager can review reports.");
    const { state, revision, withoutReward } = z.strictObject({ state: z.enum(["In review", "Accepted", "Rejected", "Duplicate"]),
      withoutReward: z.boolean().optional(),
      revision: z.number().int().positive().optional() }).parse(data);
    if (state === "Accepted") {
      const latest = await snapshot(project, rpc).catch(() => {
        throw new Problem(503, "Could not verify the reservation deadline. Retry before accepting.");
      });
      if (reviewOpen(latest) === Boolean(withoutReward)) {
        throw new Problem(409, "The reservation window changed. Review the updated terms before accepting.");
      }
    }
    const result = await db.query(
      `WITH changed AS (UPDATE reports SET state=$1, updated_at=now(), revision=revision+1
       WHERE vault=$2 AND id=$3 AND triager=$4 AND author<>$4 AND state=$5 AND review_epoch=$6
         AND ($7::integer IS NULL OR revision=$7)
         AND ($8 OR EXISTS(SELECT 1 FROM programs WHERE vault=$2 AND active_triager=$4 AND triager_epoch=$6))
       RETURNING id,revision,state,triager)
       INSERT INTO report_events(report_id,revision,state,actor,kind) SELECT id,revision,state,triager,'state' FROM changed`,
      [state, vault, id, wallet, state === "In review" ? "Submitted" : "In review", project.triagerEpoch ?? 1,
        revision ?? null, project.version !== 2]);
    if (!result.rowCount) throw new Problem(409, "Review has changed. Refresh the inbox.");
    return json({ id, state });
  }
  if (action === "consent") {
    const row = await authorizedCase(wallet, project, id);
    if (row.author !== wallet) throw new Problem(403, "Only the researcher can renew reward consent.");
    const signed = consent.parse(data);
    await verifyConsent(wallet, signed, vault);
    if (!reviewOpen(await snapshot(project, rpc))) throw new Problem(409, "The review window has ended.");
    const result = await db.query(
      `UPDATE reports SET consent_nonce=$1, deadline=$2, signature=$3, updated_at=now()
        WHERE vault=$4 AND id=$5 AND author=$6 AND award_id=$7 AND deadline<=extract(epoch FROM now())
        AND state NOT IN ('Rejected','Duplicate') RETURNING id`,
      [signed.nonce, signed.deadline, signed.signature, vault, id, wallet, signed.awardId]);
    if (!result.rowCount) throw new Problem(409, "Consent cannot be renewed.");
    return json({ id });
  }
  throw new Problem(404, "Unknown action.");
}
