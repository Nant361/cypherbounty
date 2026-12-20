import { getAddress, isAddress, keccak256, toHex, zeroAddress, type Address } from "viem";
import { z } from "zod";
import { parseAmount } from "@chain/src/input";
import { display, sandbox, token, type Policy } from "./program";

const text = (min: number, max: number, label: string) => z.string().trim()
  .min(min, label + " must have at least " + min + " characters.")
  .max(max, label + " must fit within " + max + " characters.")
  .refine(v => !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(v.replaceAll("\n","")),
    label + " contains unsupported characters.");

export function policySchema(owner: Address) {
  return z.strictObject({
    version: z.literal(2).optional(),
    title: text(3, 72, "Program name").refine(v => !v.includes("\n") &&
      v.toLowerCase() !== sandbox.title.toLowerCase(), "Choose a different program name."),
    description: text(10, 480, "Description"),
    scope: z.array(text(2, 120, "Scope item").refine(v => !v.includes("\n"), "Use one scope item per line."))
      .min(1, "Add at least one scope item.").max(12, "Use at most 12 scope items.")
      .refine(list => new Set(list.map(v => v.toLowerCase())).size === list.length, "Remove duplicate scope items."),
    rules: text(10, 3000, "Rules"),
    triager: z.string().trim().refine(v => isAddress(v) && getAddress(v) !== zeroAddress &&
      getAddress(v) !== owner && getAddress(v) !== token, "Use a valid, nonzero triager address different from the customer and token.")
      .transform(v => getAddress(v)),
    cap: z.string().trim().transform((v, ctx) => {
      try { return display(parseAmount(v)); }
      catch {
        ctx.addIssue({ code: "custom", message: "Enter a positive reward limit with up to six decimal places." });
        return z.NEVER;
      }
    }),
    settlement: z.number().int().positive().max(365 * 86400),
  }).refine(p => p.settlement % 86400 === 0 || (p.version === 2 && p.settlement === 300),
    "Use whole days or choose a five-minute test window.");
}

// Fixed order and explicit units keep the commitment stable through JSONB and browser round trips.
export function policyHash(owner: Address, p: Policy) {
  return keccak256(toHex(JSON.stringify([
    p.version === 2 ? "CipherBounty/2" : "CipherBounty/1", 97, token, owner, p.triager, p.title, p.description,
    p.scope, p.rules, parseAmount(p.cap).toString(), p.settlement,
  ])));
}
