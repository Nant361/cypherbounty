import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Decryption, ZamaSDK } from "@zama-fhe/sdk";
import { node } from "@zama-fhe/sdk/node";
import {
  createPublicClient, createWalletClient, custom, decodeFunctionData, toHex, zeroHash, type Hex,
} from "viem";
import { bscTestnet as chain } from "viem/chains";
import { createEscrow, programEscrowAbi as abi } from "./index.ts";

const address = "0x1111111111111111111111111111111111111111";
const account = "0x2222222222222222222222222222222222222222";
const handle = toHex(24, { size: 32 });
const awardId = toHex(31, { size: 32 });

function setup(t: TestContext) {
  const state = { id: 7n, handle };
  const transport = custom({
    async request({ method, params }: { method: string; params: [{ data: Hex }, string] }) {
      switch (method) {
        case "eth_chainId": return "0x61";
        case "eth_accounts": return [account];
        case "eth_blockNumber": return "0x100";
        case "eth_call": {
          const { functionName } = decodeFunctionData({ abi, data: params[0].data });
          if (functionName === "pendingId") return toHex(state.id, { size: 32 });
          assert.equal(params[1], "0x100");
          if (functionName === "pendingOperation") return toHex(3, { size: 32 });
          if (functionName === "pendingAward") return awardId;
          if (functionName === "resultHandle") return state.handle;
          throw new Error("Unexpected read " + functionName);
        }
        default: throw new Error("Unexpected wallet operation " + method);
      }
    },
  }, { retryCount: 0 });
  const client = createEscrow({
    escrow: address, relayer: node(),
    publicClient: createPublicClient({ chain, transport }),
    walletClient: createWalletClient({ chain, account, transport }),
  });
  t.after(() => client.dispose());
  return { client, state };
}

test("funding and reservation calldata contain SDK handles and proofs", async t => {
  const { client } = setup(t);
  const encrypt = t.mock.method(ZamaSDK.prototype, "encrypt", async () => ({
    encryptedValues: [handle], inputProof: "0xaabb",
  }));
  const deposit = await client.prepareFunding("100");
  assert.equal(deposit.to, address);
  assert.equal(deposit.chainId, 97);
  assert.deepEqual(decodeFunctionData({ abi, data: deposit.data }), {
    functionName: "fund", args: [handle, "0xaabb"],
  });
  const reserve = await client.prepareReservation(awardId, "40");
  assert.deepEqual(decodeFunctionData({ abi, data: reserve.data }), {
    functionName: "reserve", args: [awardId, handle, "0xaabb"],
  });
  await assert.rejects(client.prepareReservation(zeroHash, "40"), /Invalid awardId/);
  assert.equal(encrypt.mock.callCount(), 2);
});

test("a resumed pending payment prepares only finalize with the matching proof", async t => {
  const { client, state } = setup(t);
  const decrypt = t.mock.method(Decryption.prototype, "decryptPublicValues", async () => ({
    clearValues: { [handle]: 1 }, abiEncodedClearValues: toHex(1, { size: 32 }), decryptionProof: "0x1234",
  }));
  assert.deepEqual(await client.readPending(), { id: 7n, operation: "Claim", awardId, handle });
  await assert.rejects(client.prepareFinalization(8n), /no longer pending/);
  assert.equal(decrypt.mock.callCount(), 0);
  const tx = await client.prepareFinalization(7n);
  assert.deepEqual(decrypt.mock.calls[0].arguments[0], [handle]);
  assert.deepEqual(decodeFunctionData({ abi, data: tx.data }), {
    functionName: "finalize", args: [7n, 1, "0x1234"],
  });
  state.id = 0n;
  assert.equal(await client.readPending(), null);
  await assert.rejects(client.prepareFinalization(7n), /no longer pending/);
});

test("a relayer outage leaves the same claim resumable without a second transfer", async t => {
  const { client, state } = setup(t);
  const claim = await client.readPending();
  let offline = true;
  const attempts = t.mock.method(Decryption.prototype, "decryptPublicValues", async () => {
    if (offline) throw new Error("Relayer temporarily offline");
    return { clearValues: { [handle]: 1 }, abiEncodedClearValues: toHex(1, { size: 32 }), decryptionProof: "0x1234" };
  });
  await assert.rejects(client.prepareFinalization(7n), /Relayer temporarily offline/);
  assert.deepEqual(await client.readPending(), claim);
  offline = false;
  const tx = await client.prepareFinalization(7n);
  assert.deepEqual(attempts.mock.calls.map(call => call.arguments[0]), [[handle], [handle]]);
  assert.deepEqual(decodeFunctionData({ abi, data: tx.data }), {
    functionName: "finalize", args: [7n, 1, "0x1234"],
  });
  state.id = 0n;
  await assert.rejects(client.prepareFinalization(7n), /no longer pending/);
  assert.equal(attempts.mock.callCount(), 2);
});

test("a concurrent finalizer invalidates the prepared transaction", async t => {
  const { client, state } = setup(t);
  t.mock.method(Decryption.prototype, "decryptPublicValues", async () => {
    state.id = 8n;
    return { clearValues: { [handle]: 0 }, abiEncodedClearValues: zeroHash, decryptionProof: "0xabcd" };
  });
  await assert.rejects(client.prepareFinalization(7n), /Operation changed/);
  state.handle = zeroHash;
  await assert.rejects(client.readPending(), /Invalid pending operation/);
});
