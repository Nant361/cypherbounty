"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatEther, parseEther, type Address } from "viem";
import { chain } from "@shared/network";

export function GasBalance({ account, estimated }: { account: Address; estimated?: string }) {
  const [enabled, setEnabled] = useState(false);
  const balance = useQuery({
    queryKey: ["gas", account],
    queryFn: () => chain.getBalance({ address: account }),
    enabled, retry: false, gcTime: 0,
  });
  const amount = balance.error ? undefined : balance.data;
  const low = amount !== undefined && (amount === 0n || (estimated && amount < parseEther(estimated)));
  return <div className="stack-tight">
    <div className="between">
      <small role="status">{balance.error ? "Gas balance unavailable. Check your wallet on BSC Testnet." :
        amount === undefined ? "Transactions use tBNB for gas." : <>Gas balance <code>{formatEther(amount)} tBNB</code></>}</small>
      <button type="button" className="link" disabled={balance.isFetching}
        onClick={() => enabled ? balance.refetch() : setEnabled(true)}>
        {balance.isFetching ? "Checking balance…" : enabled ? "Refresh gas balance" : "Check gas balance"}
      </button>
    </div>
    {low && <small role="alert">Add tBNB from a BSC Testnet faucet to this wallet before signing.
      {estimated && <> The estimated fee is {estimated} tBNB.</>}</small>}
  </div>;
}
