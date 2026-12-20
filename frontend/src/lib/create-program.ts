import { formatEther, isAddressEqual, type Address, type Hex, type WalletClient } from "viem";
import { bscTestnet } from "viem/chains";
import { api, Notice, walletFailure } from "./api";
import { chain } from "@shared/network";
import { deploymentData } from "@shared/deployment";
import { policySchema } from "@shared/policy";
import type { Policy, Project } from "@shared/program";
import { assertWallet } from "./use-wallet";
import { waitForReceipt } from "./transactions";

export type PendingDeployment = { policy: Policy; hash?: Hex };
export const pendingKey = (owner: Address) => "cb-deploy:97:" + owner;

export function restoreDeployment(owner: Address): PendingDeployment | undefined {
  const saved = localStorage.getItem(pendingKey(owner));
  if (!saved) return;
  const { policy, hash } = JSON.parse(saved);
  if (hash && !/^0x[0-9a-f]{64}$/.test(hash)) throw new Notice("Invalid saved deployment.");
  return { policy: policySchema(owner).parse(policy), hash };
}

export async function estimateDeployment(owner: Address, policy: Policy) {
  const data = deploymentData(owner, policy);
  const [network, gas, price] = await Promise.all([
    chain.getChainId(), chain.estimateGas({ account: owner, data }), chain.getGasPrice(),
  ]);
  if (network !== 97 || gas <= 0n || price <= 0n) throw new Notice("Unable to verify the BSC Testnet estimate.");
  return { gas: gas * 13n / 10n + 10_000n, cost: formatEther(gas * price) };
}

export async function deployProgram(owner: Address, wallet: WalletClient, policy: Policy, gas: bigint) {
  const signer = await assertWallet(wallet);
  if (!isAddressEqual(signer.address, owner)) throw new Notice("Reconnect the customer wallet.");
  const key = pendingKey(owner);
  if (localStorage.getItem(key)) {
    throw new Notice("A deployment already exists in this browser. Reload to check its transaction.");
  }
  // Reserve this slot before the prompt. If the provider disconnects after sending,
  // recovery asks for the original transaction instead of broadcasting a second one.
  const reserved = JSON.stringify({ policy });
  localStorage.setItem(key, reserved);
  let hash: Hex;
  try {
    hash = await wallet.sendTransaction({
      chain: bscTestnet, account: signer, data: deploymentData(owner, policy), gas,
    });
  } catch (err) {
    const reason = walletFailure(err);
    if (reason === "declined" || reason === "gas") {
      if (localStorage.getItem(key) === reserved) localStorage.removeItem(key);
      throw err;
    }
    if (reason === "pending" || reason === "disconnected") throw err;
    throw new Notice("The wallet didn’t return a deployment hash. Check its activity for a contract creation before deploying again.");
  }
  if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(hash)) {
    throw new Notice("The wallet returned an invalid hash. Find the deployment in your wallet activity before continuing.");
  }
  hash = hash.toLowerCase() as Hex;
  try { localStorage.setItem(key, JSON.stringify({ policy, hash })); }
  catch { /* Keep the confirmed hash in the page even if the browser runs out of storage. */ }
  return hash;
}

export async function finishDeployment(owner: Address, policy: Policy, hash: Hex, recovering = false) {
  if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new Notice("Enter the deployment transaction hash from BscScan.");
  const receipt = await waitForReceipt(hash, recovering);
  if (receipt.transactionHash !== hash || receipt.status !== "success" || !receipt.contractAddress ||
      receipt.from.toLowerCase() !== owner.toLowerCase()) {
    throw new Notice("Check the transaction. It did not deploy an escrow from this wallet.");
  }
  const project = await api<Project>("programs", owner, { policy, hash });
  if (project.address.toLowerCase() !== receipt.contractAddress.toLowerCase() || project.owner !== owner ||
      project.deployHash !== hash) throw new Notice("The registered program does not match the transaction.");
  localStorage.removeItem(pendingKey(owner));
  return project;
}
