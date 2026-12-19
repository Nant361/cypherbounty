import { test } from "node:test";
import assert from "node:assert/strict";
import { revealError } from "../../apps/web/src/lib/reveal-error.ts";

test("a failed reveal distinguishes explicit denials from signatures and infrastructure failures",()=>{
  const denied = new Error("User is not authorized to decrypt handle 0xdeadbeef");
  const result = revealError(new Error("Decryption failed",{cause:denied}));
  assert.match(result,/lacks permission/);
  assert.ok(!result.includes("deadbeef"));
  for (const cause of [new Error("Timeout"),new Error("HTTP 403 Forbidden"),new Error("Unauthorized"),null]) {
    assert.match(revealError(cause),/Could not verify access/);
  }
  assert.match(revealError({code:4001}),/declined the wallet signature/);
  assert.match(revealError(new Error("User rejected the request")),/declined the wallet signature/);
});
