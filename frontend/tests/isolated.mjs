import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { keccak256, zeroHash } from "viem";
import { parseAmount } from "../../backend/packages/chain/src/input.ts";
import { token } from "../../backend/shared/program.ts";

export async function isolatedDatabase(t) {
  assert.ok(!process.env.CIPHERBOUNTY_DATABASE_URL, "Run this test with the private local cluster only");
  const host = join(homedir(), ".local/share/cipherbounty/web-db");
  const port = 5497;
  const admin = new Client({ host, port, user:userInfo().username, database:"postgres" });
  await admin.connect();
  const name = "cb_test_" + randomBytes(12).toString("hex");
  try { await admin.query("CREATE DATABASE " + name); }
  catch (error) { await admin.end(); throw error; }
  let pool;
  t.after(async () => {
    try {
      await pool?.end();
      await admin.query("DROP DATABASE " + name);
    } finally { await admin.end(); }
  });
  process.env.CIPHERBOUNTY_DATABASE_URL = "postgresql:///" + name + "?host=" + encodeURIComponent(host) + "&port=" + port;
  const { db } = await import("../../backend/server/db.ts");
  pool = db;
  assert.equal((await db.query("SELECT current_database() AS name")).rows[0].name, name);
  await promisify(execFile)("bash",["backend/scripts/web-db.sh"]);
  return db;
}

export const code = "0x123456";
export function rpcFor(project) {
  return {
    getChainId: async () => 97, getBlockNumber: async () => 100n,
    getBlock: async () => ({ number:100n,timestamp:123n,hash:zeroHash }), getCode: async () => code,
    readContract: async ({functionName}) => {
      if (functionName==="nonceUsed") return false;
      if (functionName==="statusOf") return 0;
      throw Error("Unexpected read");
    },
    multicall: async ({contracts}) => {
      const values = {owner:project.owner,triager:project.triager,token,phase:1,maxReward:parseAmount(project.cap),
        settlementWindow:project.settlement,refundAfter:0n,pendingId:0n,pendingOperation:0,pendingAward:zeroHash,policyHash:project.policyHash};
      return contracts.map(c => values[c.functionName]);
    },
  };
}
export const testProgram = p => ({...p,runtimeHash:keccak256(code)});
