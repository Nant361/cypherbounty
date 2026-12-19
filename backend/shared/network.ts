import { createPublicClient, fallback, http } from "viem";
import { bscTestnet } from "viem/chains";
import { dataSeedUrl, publicNodeUrl } from "@chain/src/history";

export function rpcTransport() {
  const options = { timeout: 10_000, retryCount: 0 } as const;
  return fallback([
    http(publicNodeUrl, options),
    http(dataSeedUrl, options),
  ], { retryCount: 1 });
}
export const chain = createPublicClient({
  chain: bscTestnet, transport: rpcTransport(), cacheTime: 0, pollingInterval: 1500,
});
