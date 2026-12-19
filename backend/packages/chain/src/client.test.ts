import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Decryption, ZamaSDK } from "@zama-fhe/sdk";
import { node } from "@zama-fhe/sdk/node";
import {
  createPublicClient, createWalletClient, custom, hashTypedData, maxUint64, maxUint256,
  toHex, zeroAddress, zeroHash, type Address,
} from "viem";
import { bsc, bscTestnet } from "viem/chains";
import { awardConsentTypedData, createCipherBountyClient, parseAmount } from "./client.ts";

const escrow = "0x1111111111111111111111111111111111111111";
const owner = "0x2222222222222222222222222222222222222222";
const recipient = "0x3333333333333333333333333333333333333333";
const amountHandle = toHex(123n, { size: 32 });
const resultHandle = toHex(456n, { size: 32 });
const consent = { awardId: toHex(789n, { size: 32 }), recipient, nonce: 0n, deadline: 1_900_000_000n } as const;

// Only chain and account checks use this transport. No wallet or network access.
function fixture(t: TestContext) {
  const state = { account: owner as Address, chainId: 97 };
  const transport = custom({
    async request({ method }: { method: string }) {
      if (method === "eth_chainId") return toHex(state.chainId);
      if (method === "eth_accounts") return [state.account];
      throw new Error("Unexpected RPC call: " + method);
    },
  }, { retryCount: 0 });
  const publicClient = createPublicClient({ chain: bscTestnet, transport });
  const walletClient = createWalletClient({ chain: bscTestnet, account: owner, transport });
  const client = createCipherBountyClient({ escrow, publicClient, walletClient, relayer: node() });
  t.after(() => client.dispose());
  return { client, state, publicClient, walletClient, transport };
}

test("parses six decimals exactly up through the uint64 limit", () => {
  assert.equal(parseAmount("1"), 1_000_000n);
  assert.equal(parseAmount("1.25"), 1_250_000n);
  assert.equal(parseAmount("0.000001"), 1n);
  assert.equal(parseAmount("18446744073709.551615"), maxUint64);
  for (const input of ["", "0", "0.000000", "01", "-1", "+1", "1.", ".5", " 1", "1\n", "1,25",
    "1e2", "0.9999999", "1.0000000", "18446744073709.551616"]) {
    assert.throws(() => parseAmount(input));
  }
});

test("consent uses the exact escrow EIP-712 domain, field types and order", () => {
  const data = awardConsentTypedData(escrow, consent);
  assert.deepEqual(data.domain, { name: "CipherBounty", version: "1", chainId: 97, verifyingContract: escrow });
  const fields = data.types[data.primaryType].map(({ name, type }) => type + " " + name);
  assert.equal(data.primaryType + "(" + fields.join(",") + ")",
    "AwardConsent(bytes32 awardId,address recipient,uint256 nonce,uint256 deadline)");
  assert.deepEqual(data.message, consent);
  // Fixed digest from Foundry cast abi-encode and cast keccak, independently of viem.
  assert.equal(hashTypedData(data), "0xb31f6baa73883a52bbbc7cc9ccc79cf3a90897d236ac21868f362a8fb9e380ff");
  assert.notEqual(hashTypedData(data), hashTypedData(awardConsentTypedData(owner, consent)));
  assert.throws(() => awardConsentTypedData(zeroAddress, consent));
  assert.throws(() => awardConsentTypedData(escrow, { ...consent, recipient: zeroAddress }));
  assert.throws(() => awardConsentTypedData(escrow, { ...consent, recipient: escrow }));
  assert.throws(() => awardConsentTypedData(escrow, { ...consent, awardId: zeroHash }));
  assert.throws(() => awardConsentTypedData(escrow, { ...consent, nonce: -1n }));
  assert.throws(() => awardConsentTypedData(escrow, { ...consent, deadline: maxUint256 + 1n }));
});

test("encrypts one euint64 for the connected caller and escrow", async (t) => {
  const { client } = fixture(t);
  const encrypt = t.mock.method(ZamaSDK.prototype, "encrypt", async () => ({
    encryptedValues: [amountHandle], inputProof: "0x1234",
  }));
  assert.deepEqual(await client.encryptAmount("1.25"), { encryptedAmount: amountHandle, inputProof: "0x1234" });
  assert.deepEqual(encrypt.mock.calls[0].arguments[0], {
    contractAddress: escrow, userAddress: owner, values: [{ type: "euint64", value: 1_250_000n }],
  });
  await assert.rejects(client.encryptAmount("0.0000009"));
  assert.equal(encrypt.mock.callCount(), 1);
  encrypt.mock.mockImplementationOnce(async () => ({ encryptedValues: [amountHandle], inputProof: "0x" }));
  await assert.rejects(client.encryptAmount("1"), /proof/);
});

test("public decryption accepts only one consistent result code and a proof", async (t) => {
  const { client } = fixture(t);
  let code = 0;
  let encoded = 0;
  let proof = "0xabcd";
  const decrypt = t.mock.method(Decryption.prototype, "decryptPublicValues", async () => ({
    clearValues: { [resultHandle]: code },
    abiEncodedClearValues: toHex(encoded, { size: 32 }),
    decryptionProof: proof,
  }));
  for (const result of [0, 1, 2]) {
    code = encoded = result;
    assert.deepEqual(await client.decryptResult(resultHandle), {
      result, abiEncodedClearValues: toHex(result, { size: 32 }), decryptionProof: proof,
    });
    assert.deepEqual(decrypt.mock.calls[result].arguments[0], [resultHandle]);
  }
  code = encoded = 3;
  await assert.rejects(client.decryptResult(resultHandle), /Invalid escrow result/);
  code = 1;
  await assert.rejects(client.decryptResult(resultHandle), /Invalid escrow result/);
  encoded = 1;
  proof = "0x";
  await assert.rejects(client.decryptResult(resultHandle), /proof/);
  await assert.rejects(client.decryptResult(zeroHash), /bytes32/);
});

test("private reads use the escrow permit and never fall back to public disclosure", async (t) => {
  const { client, state } = fixture(t);
  const disclose = t.mock.method(Decryption.prototype, "decryptPublicValues", () => assert.fail());
  const decrypt = t.mock.method(Decryption.prototype, "decryptValues", async () => ({ [amountHandle]: 0n }));
  assert.equal(await client.decryptAmount(amountHandle), 0n);
  assert.deepEqual(decrypt.mock.calls[0].arguments[0], [{ contractAddress: escrow, encryptedValue: amountHandle }]);
  decrypt.mock.mockImplementationOnce(async () => { throw new Error("ACL denied"); });
  await assert.rejects(client.decryptAmount(amountHandle), /ACL denied/);
  decrypt.mock.mockImplementationOnce(async () => {
    state.account = recipient;
    return { [amountHandle]: 1n };
  });
  await assert.rejects(client.decryptAmount(amountHandle), /Reconnect/);
  assert.equal(disclose.mock.callCount(), 0);
});

test("reputation permits 128-bit totals without widening token amounts", async (t) => {
  const { client } = fixture(t);
  let value = maxUint64 + 1n;
  t.mock.method(Decryption.prototype, "decryptValues", async () => ({ [amountHandle]: value }));
  await assert.rejects(client.decryptAmount(amountHandle), /Invalid decrypted amount/);
  assert.equal(await client.decryptAmount(amountHandle,128),value);
  value = 1n << 128n;
  await assert.rejects(client.decryptAmount(amountHandle,128), /Invalid decrypted amount/);
});

test("rejects mainnet, disconnected accounts and stale wallet state", async (t) => {
  const { client, walletClient, publicClient, transport, state } = fixture(t);
  const mainnet = createPublicClient({ chain: bsc, transport });
  assert.throws(() => createCipherBountyClient({ escrow, publicClient: mainnet, walletClient }), /97/);
  const disconnected = createWalletClient({ chain: bscTestnet, transport });
  assert.throws(() => createCipherBountyClient({ escrow, publicClient, walletClient: disconnected }), /Connect/);
  state.chainId = 56;
  await assert.rejects(client.encryptAmount("1"), /Reconnect/);
  state.chainId = 97;
  state.account = recipient;
  await assert.rejects(client.decryptAmount(amountHandle), /Reconnect/);
  client.dispose();
  await assert.rejects(client.encryptAmount("1"), /disposed/);
});
