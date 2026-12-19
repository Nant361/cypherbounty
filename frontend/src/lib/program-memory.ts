import type { Address } from "viem";
import { sandbox } from "@shared/program";

const key = (account?: Address) => "cb-program:97:" + (account ?? "guest");

// Saved addresses are navigation hints only. The destination checks the registry and roles.
export function rememberProgram(account: Address | undefined, address: Address) {
  try {
    if (address === sandbox.address) sessionStorage.removeItem(key(account));
    else sessionStorage.setItem(key(account), address);
  } catch { /* Explicit program links still work when storage is blocked. */ }
}

export function lastProgramPath(account?: Address) {
  try {
    const address = sessionStorage.getItem(key(account));
    if (address && /^0x[0-9a-fA-F]{40}$/.test(address)) return "/programs/" + address;
  } catch { /* No previous selection is available. */ }
  return "";
}
