import { keccak256, toHex, type Address, type Hex } from "viem";
import { z } from "zod";
import { parseAmount } from "@chain/src/input";
import type { KeyRecord, Project, Review } from "./program";

export const disclosureText = z.string().min(20).max(3000).refine(value =>
  value === value.trim() && !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(value.replaceAll("\n","")));
export const word = z.string().regex(/^0x[0-9a-f]{64}$/).transform(v => v as Hex);
export const contents = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("feedback"), text: z.string().trim().min(3).max(2000) }),
  z.strictObject({ kind: z.literal("recommendation"), severity: z.enum(["Low","Medium","High","Critical"]),
    amount: z.string().max(24).refine(v => { try { parseAmount(v); return true; } catch { return false; } }),
    text: z.string().trim().min(3).max(2000) }),
  z.strictObject({ kind: z.literal("disclosure"), text: disclosureText, salt: word }),
]);
export type Contents = z.infer<typeof contents>;
export type Message = {
  kind: Contents["kind"]; sender: Address; recipient: Address; senderKey: KeyRecord;
  ciphertext: string; version: number;
};
export type Disclosure = Message & { digest: Hex; authorApproved: boolean; sponsorApproved: boolean; published?: string };
export type History = { state: Review; kind: "state" | "handoff" | "import"; revision: number; date: string };
export type Context = {
  events: History[]; proof?: { url: string; sha: string; merged: string };
  notes: Message[]; partner?: KeyRecord; disclosure?: Disclosure;
};
export type Publication = { text: string; date: string };

export function disclosureDigest(text: string, salt: Hex) {
  return keccak256(toHex(JSON.stringify(["CipherBounty/redaction/1", salt, disclosureText.parse(text)])));
}
export function publicationStatement(project: Project, id: string, author: Address, revision: number, digest: Hex,
  ownerLabel: "Customer" | "Sponsor" = "Customer") {
  return [
    "I approve public release of this exact redacted summary on CipherBounty.",
    "BSC Testnet (97)", "Escrow " + project.address, "Report " + id, ownerLabel + " " + project.owner,
    "Researcher " + author, "Revision " + revision, "Digest " + digest,
  ].join("\n");
}
