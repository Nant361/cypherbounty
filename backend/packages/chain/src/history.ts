import { createPublicClient, http, type Hex } from "viem";
import { bscTestnet } from "viem/chains";

export const publicNodeUrl = "https://bsc-testnet-rpc.publicnode.com";
export const dataSeedUrl = "https://bsc-testnet-dataseed.bnbchain.org";

// A provider may serve the chain tip but return a successful JSON-RPC null
// for older receipts. Fall back around the viem action, after null is decoded.
export function createReceiptReader() {
  const clients = [dataSeedUrl, publicNodeUrl].map(url => createPublicClient({
    chain: bscTestnet, transport: http(url, { timeout: 4000, retryCount: 0 }),
  }));
  return async (hash: Hex) => {
    for (const client of clients) {
      const receipt = await client.getTransactionReceipt({ hash }).catch(() => null);
      if (receipt?.transactionHash === hash) return receipt;
    }
    throw new Error("Historical receipt unavailable");
  };
}
