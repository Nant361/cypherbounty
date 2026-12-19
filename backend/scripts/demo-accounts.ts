import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { type Hex, isHex } from "viem";

// Disposable chain 97 accounts only. Never load a project .env or a user's wallet.
export const demoHome = join(homedir(), ".local", "share", "cipherbounty", "bsc-testnet");
function checkPermissions(path: string, directory: boolean) {
  const stat = lstatSync(path);
  if (!(directory ? stat.isDirectory() : stat.isFile()) ||
      stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new Error("Expected a private, user-owned demo directory and account file");
  }
}

export function demoAccounts(init = false) {
  const path = join(demoHome, "test-only.json");
  if (init) mkdirSync(demoHome, { recursive: true, mode: 0o700 });
  checkPermissions(demoHome, true);
  if (init && !existsSync(path)) {
    writeFileSync(path, JSON.stringify({
      sponsor: generatePrivateKey(), triager: generatePrivateKey(), recipient: generatePrivateKey(),
    }), { flag: "wx", mode: 0o600 });
  }
  checkPermissions(path, false);
  try {
    const keys = JSON.parse(readFileSync(path, "utf8")) as Record<string, Hex>;
    function account(role: string) {
      const key = keys[role];
      if (!isHex(key) || key.length !== 66) throw new Error();
      return privateKeyToAccount(key);
    }
    const accounts = { sponsor: account("sponsor"), triager: account("triager"), recipient: account("recipient") };
    if (new Set(Object.values(accounts).map(a => a.address)).size !== 3) throw new Error();
    return accounts;
  } catch {
    throw new Error("Could not load the three distinct BSC testnet demo accounts");
  }
}
