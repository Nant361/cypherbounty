import type { Address } from "viem";
import { sandbox } from "@shared/program";

const key = (account?: Address) => "cb-program:97:" + (account ?? "guest");

// Saved addresses are navigation hints only. The destination checks the registry and roles.
export function rememberProgram(account: Address | undefined, address: Address, title?: string) {
  try {
    if (address === sandbox.address) sessionStorage.removeItem(key(account));
    else sessionStorage.setItem(key(account), address);
    const label = key(account) + ":title";
    if (title && address !== sandbox.address) sessionStorage.setItem(label, JSON.stringify({ address,title }));
    else sessionStorage.removeItem(label);
  } catch { /* Explicit program links still work when storage is blocked. */ }
}

export function programTitle(account: Address | undefined, address: string): string | undefined {
  if (address === sandbox.address) return sandbox.title;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key(account) + ":title") ?? "null");
    if (saved?.address === address && typeof saved.title === "string") return saved.title.slice(0,72);
  } catch { /* The address remains visible without a saved title. */ }
}

export function lastProgramPath(account?: Address) {
  try {
    const address = sessionStorage.getItem(key(account));
    if (address && /^0x[0-9a-fA-F]{40}$/.test(address)) return "/programs/" + address;
  } catch { /* No previous selection is available. */ }
  return "";
}
