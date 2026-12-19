import assert from "node:assert/strict";
import { test } from "node:test";
import { zeroAddress } from "viem";
import { owner, token, triager } from "../../backend/shared/program.ts";
import { wrappingCall, checkWrappingCall, underlying, wrappingState } from "../src/lib/wrapping.ts";
import { readEvidence } from "../src/lib/evidence.ts";

test("mint and wrap require the configured addresses, exact wallet and bounded public amount",async()=>{
  const values = [underlying,1n,"cUSDCMock",6,6,1000000n,1000000n];
  const rpc=arr=>({multicall:async()=>arr});
  assert.deepEqual(await wrappingState(owner,rpc(values)),{balance:1000000n,allowance:1000000n});
  for (const [index,value] of [[0,zeroAddress],[1,2n],[2,"other"],[3,18],[4,18]]) {
    await assert.rejects(wrappingState(owner,rpc(values.with(index,value))));
  }
  for(const method of ["mint","approve","wrap"]) {
    const {to,data}=wrappingCall(method,owner,1000000n);
    assert.equal(checkWrappingCall(owner,to,data).functionName,method);
    assert.throws(()=>checkWrappingCall(owner,to===token?underlying:token,data));
    if(method!=="approve") {
      assert.throws(()=>checkWrappingCall(triager,to,data));
      assert.throws(()=>wrappingCall(method,owner,0n));
    }
    assert.throws(()=>wrappingCall(method,owner,10000001n));
  }
  assert.equal(wrappingCall("approve",owner,0n).to,underlying);
});

test("evidence rejects invalid filenames, unsupported types, oversize bundles and extra files", async()=>{
  const file=(name="image.png",type="image/png",size=10)=>new File([new Uint8Array(size)],name,{type});
  const [sample]=await readEvidence([file()]);
  assert.equal(atob(sample.data).length,10);
  for (const bad of [[file("../photo.png")],[file("page.html","text/html")],[file("sample.txt")],
    [file(),file(),file(),file()],[file("big.txt","text/plain",2*1024*1024),file()]]) {
    await assert.rejects(readEvidence(bad));
  }
});
