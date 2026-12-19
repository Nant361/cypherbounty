import { MemoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet } from "@zama-fhe/sdk/chains";
import type { NodeRelayerConfig } from "@zama-fhe/sdk/node";
import { createConfig } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import {
  isAddressEqual, maxUint64, toHex,
  type Address, type Hex, type PublicClient, type WalletClient,
} from "viem";

import { checkAddress, checkWord, checkProof, parseAmount } from "./input.ts";
export { parseAmount, awardConsentTypedData, type AwardConsent } from "./input.ts";

export interface CipherBountyClientOptions {
  escrow: Address;
  publicClient: PublicClient;
  walletClient: WalletClient;
  /** Defaults to browser encryption. For scripts pass node() from @zama-fhe/sdk/node. */
  relayer?: ReturnType<typeof web> | NodeRelayerConfig;
}

/** Bind one connected wallet to one escrow. Dispose and recreate on account or chain changes. */
export function createCipherBountyClient({
  escrow, publicClient, walletClient, relayer = web(),
}: CipherBountyClientOptions) {
  checkAddress(escrow);
  if (!walletClient.account) throw new Error("Connect a wallet account first");
  const userAddress = walletClient.account.address;
  checkAddress(userAddress);
  const chainId = bscTestnet.id;
  if (walletClient.chain?.id !== chainId || publicClient.chain?.id !== chainId) {
    throw new Error("Both clients must use BSC Testnet (97)");
  }
  const sdk = new ZamaSDK(createConfig({
    chains: [bscTestnet], relayers: { [chainId]: relayer },
    publicClient, walletClient, storage: new MemoryStorage(), telemetry: false,
  }));
  let disposed = false;
  async function checkSession() {
    if (disposed) throw new Error("Client disposed");
    const [rpcChain, walletChain, [active]] = await Promise.all([
      publicClient.getChainId(), walletClient.getChainId(), walletClient.getAddresses(),
    ]);
    if (disposed || rpcChain !== chainId || walletChain !== chainId ||
        !active || !isAddressEqual(active, userAddress)) {
      throw new Error("Wallet or network changed. Reconnect to BSC Testnet (97)");
    }
  }

  return {
    async encryptAmount(input: string) {
      const value = parseAmount(input);
      await checkSession();
      const { encryptedValues, inputProof } = await sdk.encrypt({
        contractAddress: escrow, userAddress, values: [{ type: "euint64", value }],
      });
      const [encryptedAmount] = encryptedValues;
      checkWord(encryptedAmount);
      checkProof(inputProof);
      await checkSession();
      return { encryptedAmount, inputProof };
    },

    /** The contract must verify the proof against the pending handle before marking anything paid. */
    async decryptResult(handle: Hex) {
      checkWord(handle);
      await checkSession();
      const { clearValues, abiEncodedClearValues, decryptionProof } =
        await sdk.decryption.decryptPublicValues([handle]);
      await checkSession();
      const result = clearValues[handle] ?? clearValues[handle.toLowerCase() as Hex];
      if ((result !== 0 && result !== 1 && result !== 2) ||
          abiEncodedClearValues !== toHex(result, { size: 32 })) {
        throw new Error("Invalid escrow result");
      }
      checkProof(decryptionProof);
      return { result, abiEncodedClearValues, decryptionProof } as const;
    },

    /** The SDK obtains a wallet-signed permit scoped to this escrow, never a public decryption. */
    async decryptAmount(handle: Hex, width: 64 | 128 = 64): Promise<bigint> {
      checkWord(handle);
      await checkSession();
      const values = await sdk.decryption.decryptValues([{ contractAddress: escrow, encryptedValue: handle }]);
      await checkSession();
      const value = values[handle] ?? values[handle.toLowerCase() as Hex];
      if (typeof value !== "bigint" || value < 0n || value > (width === 128 ? (1n << 128n) - 1n : maxUint64)) {
        throw new Error("Invalid decrypted amount");
      }
      return value;
    },

    dispose() {
      disposed = true;
      sdk.terminate();
    },
  };
}
