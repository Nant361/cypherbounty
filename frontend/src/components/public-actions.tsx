"use client";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { useIdentity } from "./wallet";

const subscribeHydration = () => () => {};

// A returning wallet can be missing on the server and during reconnection.
// Show guest shortcuts only after we know there is no connected account.
export function usePublicActions() {
  const identity = useIdentity();
  const hydrated = useSyncExternalStore(subscribeHydration, () => true, () => false);
  const ready = hydrated && !identity.isReconnecting && !identity.checking;
  const guest = ready && !identity.account;
  const matches = !identity.sessionRole || identity.sessionRole === identity.login;
  const role = ready && identity.account && matches ? identity.login : undefined;
  return {
    account: identity.account, signedIn: identity.signedIn, ready, guest, role,
    canCreate: guest || role === "customer",
    canResearch: guest || role === "researcher",
  };
}

export function HomeCreateLink() {
  const { canCreate } = usePublicActions();
  return canCreate ? <Link href="/programs/new" prefetch={false} className="link">Create program</Link> : null;
}
