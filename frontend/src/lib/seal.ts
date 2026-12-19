import { createMessage, decrypt, decryptKey, encrypt, generateKey, readKey, readMessage,
  readPrivateKey, type PrivateKey } from "openpgp";
import { verifyMessage, type Address, type Hex } from "viem";
import { z } from "zod";
import { Notice } from "./api";
import { evidence } from "./evidence";
import { contents, type Contents, type Message } from "@shared/correspondence";
import { approvalStatement, keyStatement, sandbox, type KeyRecord, type Report } from "@shared/program";

const fields = z.strictObject({
  title: z.string().trim().min(3).max(140),
  scope: z.string().min(2).max(120),
  severity: z.enum(["Low", "Medium", "High", "Critical"]),
  description: z.string().trim().min(10).max(6000),
  expected: z.string().trim().min(3).max(2000),
  files: evidence.optional(),
});
export type Content = z.infer<typeof fields>;

// A draft has one recipient and may contain incomplete fields. Never reuse a submission envelope.
const draftFields = z.strictObject({
  title: z.string().max(140), scope: z.string().max(120),
  severity: z.enum(["", "Low", "Medium", "High", "Critical"]),
  description: z.string().max(6000), expected: z.string().max(2000), files: evidence.optional(),
});
export type DraftFields = z.infer<typeof draftFields>;
const submissionAttempt = z.strictObject({
  id: z.uuid(),
  consent: z.strictObject({
    awardId: z.string().regex(/^0x[0-9a-f]{64}$/).transform(value => value as Hex),
    nonce: z.string().regex(/^[1-9][0-9]{0,77}$/),
    deadline: z.number().int().positive(),
    signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/).transform(value => value as Hex),
  }),
});
export type SubmissionAttempt = z.infer<typeof submissionAttempt>;
const draft = z.strictObject({
  purpose: z.literal("report-draft-v1"), storage: z.string(), expires: z.number().int(),
  reviewer: z.string(), fields: draftFields, attempt: submissionAttempt.optional(),
});

export async function sealDraft(storage: string, reviewer: string, expires: number, input: unknown, key: PrivateKey,
  attempt?: SubmissionAttempt) {
  const text = JSON.stringify(draft.parse({ purpose: "report-draft-v1", storage, expires, reviewer, fields: input, attempt }));
  return encrypt({ message: await createMessage({text}), signingKeys: key, encryptionKeys: key.toPublic(), format: "armored" });
}

export async function openDraft(storage: string, expires: number, ciphertext: string, key: PrivateKey) {
  const result = await decrypt({ message: await readMessage({armoredMessage:ciphertext}),
    decryptionKeys:key, verificationKeys:key.toPublic(), expectSigned:true,
    config:{maxDecompressedMessageSize:3_000_000} });
  await result.signatures[0].verified;
  const parsed = draft.parse(JSON.parse(result.data));
  if (parsed.storage !== storage || parsed.expires !== expires || expires <= Date.now()) {
    throw new Notice("This draft has expired or belongs to another account or program.");
  }
  return parsed;
}

export function makeKey(passphrase: string) {
  return generateKey({ type: "curve25519", userIDs: [{ name: "CipherBounty" }],
    passphrase, format: "armored" });
}

export async function unlock(armor: string, passphrase: string, fingerprint?: string) {
  try {
    const privateKey = await readPrivateKey({ armoredKey: armor });
    if (privateKey.isDecrypted() || (fingerprint && privateKey.getFingerprint() !== fingerprint)) throw Error();
    return await decryptKey({ privateKey, passphrase });
  } catch {
    throw new Notice("Check your report passphrase and backup. A wallet recovery phrase is never needed.");
  }
}

export async function verifiedPublicKey(item: KeyRecord, expected: Address, vault: Address) {
  const key = await readKey({ armoredKey: item.armor });
  if (item.wallet !== expected || key.isPrivate() || key.getFingerprint() !== item.fingerprint ||
    !await verifyMessage({ address: expected, signature: item.signature,
      message: keyStatement(expected, item.fingerprint, vault) })) throw new Notice("Report key verification failed.");
  return key;
}

export async function sealReport(id: string, awardId: string, account: Address, data: unknown,
  key: PrivateKey, reviewer: KeyRecord, project = sandbox) {
  const parsed = fields.safeParse(data);
  if (!parsed.success || !project.scope.includes(parsed.data.scope)) throw new Notice("Complete each field before submitting your report.");
  const reviewKey = await verifiedPublicKey(reviewer, project.triager, project.address);
  if (project.address !== sandbox.address && (!reviewer.approval || !await verifyMessage({
    address: project.owner, message: approvalStatement(project, reviewer.fingerprint), signature: reviewer.approval,
  }))) throw new Notice("The sponsor must approve the registered triager key.");
  const text = JSON.stringify({ id, awardId, account, vault: project.address, fields: parsed.data,
    epoch: project.triagerEpoch, reviewer: project.version === 2 ? project.triager : undefined });
  return encrypt({
    message: await createMessage({ text }), encryptionKeys: [key.toPublic(), reviewKey],
    signingKeys: key, format: "armored",
  });
}

export async function openReport(report: Report, key: PrivateKey, project = sandbox): Promise<Content> {
  try {
    if (!report.ciphertext || !report.authorKey) throw Error();
    const verificationKeys = await verifiedPublicKey(report.authorKey, report.author, project.address);
    const message = await readMessage({ armoredMessage: report.ciphertext });
    const result = await decrypt({ message, decryptionKeys: key, verificationKeys, expectSigned: true,
      config: { maxDecompressedMessageSize: 3_000_000 } });
    await result.signatures[0].verified;
    const clear = JSON.parse(result.data);
    if (clear.id !== report.id || clear.account !== report.author ||
        clear.awardId !== report.awardId || clear.vault !== project.address ||
        !project.scope.includes(clear.fields.scope) || (project.version === 2 && !report.needsHandoff &&
        (clear.epoch !== project.triagerEpoch || clear.reviewer !== project.triager))) throw Error();
    return fields.parse(clear.fields);
  } catch {
    throw new Notice("Could not verify this report with the current key. Check your backup.");
  }
}

export async function sealMessage(id: string, vault: Address, sender: Address, recipient: Address,
  version: number, body: Contents, key: PrivateKey, target: KeyRecord) {
  const parsed = contents.safeParse(body);
  if (!parsed.success) throw new Notice("Check your text, severity and suggested amount.");
  const publicKey = await verifiedPublicKey(target, recipient, vault);
  const text = JSON.stringify({ id, vault, sender, recipient, version, body: parsed.data });
  return encrypt({ message: await createMessage({ text }), encryptionKeys: [key.toPublic(), publicKey],
    signingKeys: key, format: "armored" });
}

export async function openMessage(id: string, vault: Address, item: Message, key: PrivateKey): Promise<Contents> {
  try {
    const verificationKeys = await verifiedPublicKey(item.senderKey, item.sender, vault);
    const message = await readMessage({ armoredMessage: item.ciphertext });
    const result = await decrypt({ message, decryptionKeys: key, verificationKeys, expectSigned: true,
      config: { maxDecompressedMessageSize: 48_000 } });
    await result.signatures[0].verified;
    const value = JSON.parse(result.data);
    if (value.id !== id || value.vault !== vault || value.version !== item.version ||
      value.sender !== item.sender || value.recipient !== item.recipient || value.body.kind !== item.kind) throw Error();
    return contents.parse(value.body);
  } catch {
    throw new Notice("Could not verify this message with your current key.");
  }
}
