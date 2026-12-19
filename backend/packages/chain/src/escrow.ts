import { encodeFunctionData, zeroHash, type Hex } from "viem";
import { bscTestnet } from "viem/chains";
import { programEscrowAbi as abi } from "./abi.ts";
import { createCipherBountyClient, type CipherBountyClientOptions } from "./client.ts";

const operations = ["None", "Fund", "Reserve", "Claim", "Refund"] as const;

/** Builds calldata only. The caller chooses when to simulate, sign and send it. */
export function createEscrow(options: CipherBountyClientOptions) {
  const { escrow: address, publicClient } = options;
  const sdk = createCipherBountyClient(options);
  const contract = { address, abi };
  const transaction = (data: Hex) => ({ to: address, data, chainId: bscTestnet.id } as const);

  async function readPending() {
    if (await publicClient.getChainId() !== bscTestnet.id) throw new Error("Expected chain 97");
    // Pin all reads to the same block. A different caller may finalize at any time.
    const blockNumber = await publicClient.getBlockNumber({ cacheTime: 0 });
    const snapshot = { ...contract, blockNumber };
    const id = await publicClient.readContract({ ...snapshot, functionName: "pendingId" });
    if (id === 0n) return null;
    const [index, awardId, handle] = await Promise.all([
      publicClient.readContract({ ...snapshot, functionName: "pendingOperation" }),
      publicClient.readContract({ ...snapshot, functionName: "pendingAward" }),
      publicClient.readContract({ ...snapshot, functionName: "resultHandle" }),
    ]);
    const operation = operations[index];
    if (!operation || operation === "None" || handle === zeroHash) {
      throw new Error("Invalid pending operation");
    }
    return { id, operation, awardId, handle };
  }

  return {
    ...sdk,
    readPending,
    async prepareFunding(amount: string) {
      const { encryptedAmount, inputProof } = await sdk.encryptAmount(amount);
      return transaction(encodeFunctionData({
        abi, functionName: "fund", args: [encryptedAmount, inputProof],
      }));
    },
    async prepareReservation(awardId: Hex, amount: string) {
      if (awardId === zeroHash || !/^0x[0-9a-fA-F]{64}$/.test(awardId)) throw new Error("Invalid awardId");
      const { encryptedAmount, inputProof } = await sdk.encryptAmount(amount);
      return transaction(encodeFunctionData({
        abi, functionName: "reserve", args: [awardId, encryptedAmount, inputProof],
      }));
    },
    async prepareFinalization(expectedId: bigint) {
      const pending = await readPending();
      if (!pending || pending.id !== expectedId) throw new Error("Operation is no longer pending");
      const { result, decryptionProof } = await sdk.decryptResult(pending.handle);
      // The final transaction must still verify the signed result on chain.
      if (await publicClient.readContract({ ...contract, functionName: "pendingId" }) !== pending.id) {
        throw new Error("Operation changed while waiting for decryption");
      }
      return transaction(encodeFunctionData({
        abi, functionName: "finalize", args: [pending.id, result, decryptionProof],
      }));
    },
  };
}
