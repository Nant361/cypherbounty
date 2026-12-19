"use client";
import { useConnection, useWalletClient } from "wagmi";
import { getAddress, isAddressEqual, type WalletClient } from "viem";
import { Notice } from "./api";

export function useWallet() {
  const { address, chainId, isConnected, isReconnecting } = useConnection();
  const { data } = useWalletClient();
  const account = address && isConnected ? getAddress(address) : undefined;
  const wrongChain = Boolean(account && chainId !== 97);
  const wallet: WalletClient | undefined = account && !wrongChain && data &&
    isAddressEqual(account, data.account.address) && data.chain.id === 97 ? data : undefined;
  return { account, wallet, wrongChain, chainId, isReconnecting };
}

export async function assertWallet(wallet: WalletClient) {
  const [active] = await wallet.getAddresses();
  if (await wallet.getChainId() !== 97 || !active || !wallet.account ||
    !isAddressEqual(active, wallet.account.address)) throw new Notice("Reconnect the correct wallet on BSC Testnet.");
  return wallet.account;
}
