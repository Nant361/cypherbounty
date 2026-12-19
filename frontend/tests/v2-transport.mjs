// Included only in the temporary integration app via webpack aliases.
import { createPublicClient, http, toHex } from "viem";
import { bscTestnet } from "viem/chains";

export const publicNodeUrl = process.env.NEXT_PUBLIC_CB_TEST_RPC;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(publicNodeUrl)) throw Error("Expected an isolated integration RPC");
export const dataSeedUrl = publicNodeUrl;
export function createReceiptReader() {
  const chain = createPublicClient({ chain:bscTestnet, transport:http(publicNodeUrl) });
  return hash => chain.getTransactionReceipt({ hash });
}

// Only replace the remote SDK boundary. The real app client still validates the
// caller, parses decimal inputs, checks pending handles and constructs calldata.
export class MemoryStorage {}
export function web() { return {}; }
export function createConfig(config) { return config; }
export class ZamaSDK {
  async encrypt({ contractAddress, userAddress, values }) {
    if (values.length !== 1 || values[0].type !== "euint64") throw Error("Unexpected test input");
    return window.testProof("reserve", { contractAddress, userAddress, amount:String(values[0].value) });
  }
  decryption = {
    async decryptValues([request]) {
      const result = await window.testProof("reveal",request);
      return { [request.encryptedValue]:BigInt(result) };
    },
    async decryptPublicValues([handle]) {
      const { outcome, decryptionProof } = await window.testProof("finalize", { handle });
      return { clearValues:{ [handle]:outcome }, abiEncodedClearValues:toHex(outcome,{size:32}), decryptionProof };
    },
  };
  terminate() {}
}
