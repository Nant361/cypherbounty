import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

// Only allow the named synthetic fields out of the isolated Foundry test.
const fields = ["deposit", "cap", "firstPaid", "before", "requested", "declinedStatus",
  "afterDecline", "reservedStatus", "reserved", "remaining", "paidStatus", "paid"];
const file = new URL("../packages/chain/demo-v2.json", import.meta.url);
const output = execFileSync("forge", ["test", "--offline", "--color", "never",
  "--match-contract", "^ProgramEscrowV2Test$", "--match-test", "^test_GuidedDemoV2\\(", "-vv"],
  { encoding: "utf8" });
assert.match(output, /\[PASS\] test_GuidedDemoV2\(\)/);
const trace = Object.fromEntries(fields.map(field => {
  const values = [...output.matchAll(new RegExp("^ +"+field+": (\\d+) *$", "gm"))];
  assert.equal(values.length, 1, "Missing or duplicate field " + field);
  const value = Number(values[0][1]);
  assert.ok(Number.isSafeInteger(value));
  return [field, value];
}));
assert.equal(trace.deposit - trace.firstPaid, trace.before);
assert.ok(trace.requested <= trace.cap && trace.requested > trace.before);
assert.equal(trace.afterDecline, trace.before);
assert.equal(trace.remaining + trace.reserved, trace.before);
assert.equal(trace.reserved, trace.paid);
assert.deepEqual([trace.declinedStatus, trace.reservedStatus, trace.paidStatus], [3, 4, 6]);
if (process.argv.includes("--write")) writeFileSync(file, JSON.stringify(trace, null, 2) + "\n");
else assert.deepEqual(trace, JSON.parse(readFileSync(file, "utf8")), "Rebuild the fixture with npm run demo:v2 -- --write");
console.log("V2 local FHEVM replay matched the walkthrough.", trace);
