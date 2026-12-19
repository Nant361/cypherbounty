import type { PrivateKey } from "openpgp";
import type { Address } from "viem";
import type { Project } from "@shared/program";
import { Notice } from "./api";
import { readEvidence } from "./evidence";
import type { SubmissionAttempt } from "./seal";

export const draftLifetime = 24 * 60 * 60 * 1000;
const prefix = "cipherbounty:draft:97:";
const pending = new Map<string, Promise<void>>();

export function draftKey(vault: Address, account: Address) {
  return prefix + vault + ":" + account;
}

// Read only public expiry metadata. An unreadable entry still needs a discard action.
export function draftExpiry(name: string) {
  let value;
  try { value = localStorage.getItem(name); }
  catch { return null; }
  if (!value) return null;
  try {
    const expires = JSON.parse(value).expires;
    if (!Number.isSafeInteger(expires) || expires > 8.64e15) return 0;
    return expires > Date.now() ? expires as number : null;
  } catch { return 0; }
}

// Expire drafts on startup even if the author never reopens their program.
export function purgeExpiredDrafts() {
  let names: (string | null)[];
  try { names = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)); }
  catch { return; }
  for (const name of names) {
    if (!name?.startsWith(prefix)) continue;
    try {
      const raw = localStorage.getItem(name);
      if (!raw) continue;
      const { expires, ciphertext } = JSON.parse(raw);
      if (typeof expires === "number" && expires <= Date.now() && typeof ciphertext === "string" &&
          localStorage.getItem(name) === raw) localStorage.removeItem(name);
    } catch { /* Leave unreadable entries for the author's explicit discard action. */ }
  }
}

export function assignment(project: Project) {
  return project.triager + ":" + (project.triagerEpoch ?? 1);
}

// Keep the previous ciphertext if a write fails. Only the latest edit can replace it.
export function reportDraft(project: Project, account: Address, secret: PrivateKey) {
  const name = draftKey(project.address, account);
  let reviewer = assignment(project);
  let attempt: SubmissionAttempt | undefined;
  let saved: string | null = null;
  let revision = 0;
  function replace(value: string | null) {
    if (localStorage.getItem(name) !== saved) {
      throw new Notice("The draft changed in another tab. Check that tab before leaving this page.");
    }
    if (value) localStorage.setItem(name, value);
    else localStorage.removeItem(name);
    saved = value;
    if (typeof window !== "undefined") window.dispatchEvent(new Event("cb-draft"));
  }
  function clear() {
    revision++;
    replace(null);
    reviewer = assignment(project);
    attempt = undefined;
  }
  async function load() {
    // A failed write during unmount leaves the last valid snapshot intact.
    await pending.get(name)?.catch(() => undefined);
    saved = localStorage.getItem(name);
    if (!saved) return;
    const { expires, ciphertext } = JSON.parse(saved);
    if (typeof expires !== "number" || typeof ciphertext !== "string") throw new Error();
    if (expires <= Date.now()) {
      clear();
      return;
    }
    const { openDraft } = await import("./seal");
    const draft = await openDraft(name, expires, ciphertext, secret);
    reviewer = draft.reviewer;
    attempt = draft.attempt;
    return draft;
  }
  async function save(data: FormData, identity = attempt) {
    const current = ++revision;
    const expires = Date.now() + draftLifetime;
    const persist = async () => {
      const { sealDraft } = await import("./seal");
      const files = await readEvidence(data.getAll("evidence"));
      if (current !== revision) return;
      // FormData omits selects whose current option is a disabled placeholder.
      const fields = Object.fromEntries(["title","scope","severity","description","expected"].map(k => [k,data.get(k) ?? ""]));
      const ciphertext = await sealDraft(name, reviewer, expires, {...fields,files}, secret, identity);
      if (current === revision) {
        replace(JSON.stringify({expires,ciphertext}));
        attempt = identity;
      }
    };
    const job = persist();
    pending.set(name, job);
    try {
      await job;
      if (identity && current !== revision) {
        throw new Notice("The draft changed while saving. Check it before submitting.");
      }
    }
    finally { if (pending.get(name) === job) pending.delete(name); }
  }
  return { load, save, clear };
}
