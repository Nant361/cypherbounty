"use client";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import type { Address } from "viem";
import { programPath } from "@shared/program";
import { draftExpiry, draftKey, draftLifetime } from "@/lib/report-draft";
import type { Session } from "./wallet";

function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener("cb-draft", update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener("cb-draft", update);
  };
}

export function useSavedDraft(vault: Address, account?: Address) {
  return useSyncExternalStore(subscribe, () => account ? draftExpiry(draftKey(vault, account)) : null, () => null);
}

function localTime(timestamp: number) {
  return new Date(timestamp).toLocaleString(undefined, {dateStyle:"medium",timeStyle:"short"});
}

export function DraftResume({session}: {session: Session}) {
  const expires = useSavedDraft(session.project.address, session.account);
  if (expires === null) return null;
  return <div className="between">
    <div><strong>Encrypted draft on this device</strong>
      <p><small>{expires ? `Saved ${localTime(expires - draftLifetime)} · Expires ${localTime(expires)}` :
        "Unlock your report key to check this draft."}</small></p>
    </div>
    <Link className="btn secondary" href={programPath(session.project, "submit")}>Resume draft</Link>
  </div>;
}
