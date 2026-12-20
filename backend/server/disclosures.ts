import { verifyMessage, type Address, type Hex } from "viem";
import { z } from "zod";
import { disclosureDigest, disclosureText, publicationStatement, word } from "@shared/correspondence";
import type { Project } from "@shared/program";
import { db, transaction } from "./db";
import { sealedFor } from "./keys";
import { authorizedCase } from "./lifecycle";
import { json, Problem, rateLimit, signature } from "./request";

const revision = z.number().int().min(1).max(2147483647);
const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("draft"), revision, digest: word,
    ciphertext: z.string().max(65536).startsWith("-----BEGIN PGP MESSAGE-----") }),
  z.strictObject({ action: z.literal("approve"), revision, digest: word, signature }),
  z.strictObject({ action: z.literal("withdraw"), revision, digest: word }),
  z.strictObject({ action: z.literal("publish"), revision, digest: word, text: disclosureText, salt: word }),
]);

export async function disclosures(project: Project) {
  const result = await db.query(
    `SELECT d.published_text AS text,d.published_at AS date FROM disclosures d JOIN reports r ON d.report_id=r.id
     WHERE r.vault=$1 AND d.published_at IS NOT NULL ORDER BY d.published_at DESC`,[project.address]);
  return json(result.rows);
}

export async function editDisclosure(wallet: Address, project: Project, id: string, data: unknown) {
  const row = await authorizedCase(wallet, project, id);
  const sponsor = wallet === project.owner;
  if (!sponsor && wallet !== row.author) throw new Problem(403, "Only the researcher and customer can review a disclosure.");
  if (!["Remediated","Closed"].includes(row.state)) throw new Problem(409, "Mark the issue remediated first.");
  const body = input.parse(data);
  await rateLimit(wallet,"disclosure");
  const { digest, revision } = body;
  const message = publicationStatement(project, id, row.author, revision, digest);
  const stale = () => new Problem(409, "The disclosure changed. Review the latest revision.");
  if (body.action === "draft") {
    const partner = sponsor ? row.author : project.owner;
    const sealed = await sealedFor(body.ciphertext,project,wallet,partner);
    const saved = revision === 1
      ? await db.query(`INSERT INTO disclosures(report_id,revision,editor,ciphertext,digest) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT DO NOTHING`,[id,revision,wallet,sealed,digest])
      : await db.query(`UPDATE disclosures SET revision=$2,editor=$3,ciphertext=$4,digest=$5,
          author_signature=NULL,sponsor_signature=NULL
          WHERE report_id=$1 AND revision=$2-1 AND published_at IS NULL`,[id,revision,wallet,sealed,digest]);
    if (!saved.rowCount) throw stale();
  } else if (body.action === "approve" || body.action === "withdraw") {
    const signed = body.action === "approve" ? body.signature : null;
    if (signed && !await verifyMessage({ address:wallet, message, signature:signed })) {
      throw new Problem(403, "The signature does not approve this revision.");
    }
    const column = sponsor ? "sponsor_signature" : "author_signature";
    const saved = await db.query(
      `UPDATE disclosures SET ${column}=$4 WHERE report_id=$1 AND revision=$2 AND digest=$3 AND published_at IS NULL`,
      [id,revision,digest,signed]);
    if (!saved.rowCount) throw stale();
  } else {
    if (disclosureDigest(body.text,body.salt) !== digest) throw new Problem(400, "The redacted summary has changed.");
    // Either party may have approved this exact revision before the owner label changed.
    const oldMessage = publicationStatement(project, id, row.author, revision, digest, "Sponsor");
    const approved = async (address: Address, signature: Hex) =>
      await verifyMessage({ address, message, signature }) || await verifyMessage({ address, message: oldMessage, signature });
    await transaction(async client => {
      const result = await client.query<{ author_signature: Hex; sponsor_signature: Hex }>(
        `SELECT author_signature,sponsor_signature FROM disclosures WHERE report_id=$1 AND revision=$2
         AND digest=$3 AND published_at IS NULL FOR UPDATE`,[id,revision,digest]);
      const current = result.rows[0];
      if (!current?.author_signature || !current.sponsor_signature ||
          !await approved(row.author, current.author_signature) ||
          !await approved(project.owner, current.sponsor_signature)) {
        throw new Problem(409, "Both parties must approve this exact revision before publication.");
      }
      await client.query("UPDATE disclosures SET published_text=$2,published_at=now() WHERE report_id=$1",[id,body.text]);
    });
  }
  return json({ id, revision });
}
