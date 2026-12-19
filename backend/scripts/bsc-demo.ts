import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  createPublicClient, encodeDeployData, formatEther, getContractAddress, http, isAddressEqual,
  keccak256, parseAbi, parseEther, toHex, type Address, type Hex, type TransactionReceipt,
} from "viem";
import { bscTestnet as chain } from "viem/chains";
import { demoAccounts, demoHome } from "./demo-accounts.ts";
import { programEscrowAbi as abi } from "../packages/chain/src/index.ts";

export const transport = http("https://bsc-testnet-dataseed.bnbchain.org", { timeout: 20_000 });
export const rpc = createPublicClient({ chain, transport, cacheTime: 0, pollingInterval: 1200 });
export const token = "0xbD875FBC6048461f703691793049Da082CeF9e78";
export const usdc = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
export const assets = parseAbi([
  "function symbol() view returns (string)", "function decimals() view returns (uint8)",
  "function underlying() view returns (address)", "function rate() view returns (uint256)",
  "function mint(address,uint256)", "function approve(address,uint256) returns (bool)",
  "function wrap(address,uint256)", "function setOperator(address,uint48)",
  "function isOperator(address,address) view returns (bool)",
  "function confidentialBalanceOf(address) view returns (bytes32)",
]);

type Role = "sponsor" | "triager" | "recipient";
type Request = { to?: Address; data?: Hex; value?: bigint };
type State = {
  chainId: 97; accounts: Record<Role, Address>; vault: Address; awardId: Hex; creationHash: Hex;
  transactions: Record<string, Hex>; verified?: boolean;
};
export function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export async function setup(init: boolean) {
  ensure(await rpc.getChainId() === 97, "Expected BSC Testnet");
  const keys = demoAccounts(init);
  const accounts = {
    sponsor: keys.sponsor.address, triager: keys.triager.address, recipient: keys.recipient.address,
  };
  const { sponsor, triager } = accounts;
  const asset = { address: token, abi: assets } as const;
  const [underlying, symbol, rate, decimals, balance, gasPrice] = await Promise.all([
    rpc.readContract({ ...asset, functionName: "underlying" }),
    rpc.readContract({ ...asset, functionName: "symbol" }),
    rpc.readContract({ ...asset, functionName: "rate" }),
    rpc.readContract({ ...asset, functionName: "decimals" }),
    rpc.getBalance({ address: sponsor }), rpc.getGasPrice(),
  ]);
  ensure(isAddressEqual(underlying, usdc) && symbol === "cUSDCMock" && rate === 1n && decimals === 6,
    "Unexpected testnet wrapper");
  const artifact = new URL("../contracts/out/ProgramEscrow.sol/ProgramEscrow.json", import.meta.url);
  const bytecode = JSON.parse(readFileSync(artifact, "utf8")).bytecode.object as Hex;
  const policy = keccak256(toHex("demo-policy-v1"));
  const creation = encodeDeployData({
    abi, bytecode, args: [token, triager, 100_000_000n, 172800, policy],
  });
  const path = join(demoHome, "run.json");
  const state: State = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {
    chainId: 97, accounts, vault: getContractAddress({ from: sponsor, nonce: 0n }),
    awardId: toHex(randomBytes(32)), creationHash: keccak256(creation), transactions: {},
  };
  ensure(state.chainId === 97 && JSON.stringify(state.accounts) === JSON.stringify(accounts)
    && state.vault === getContractAddress({ from: sponsor, nonce: 0n })
    && state.creationHash === keccak256(creation), "Demo accounts or build changed. Inspect the existing run.");
  function save() {
    writeFileSync(path + ".tmp", JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
    renameSync(path + ".tmp", path);
  }
  console.log("BSC Testnet 97. Sponsor", sponsor, formatEther(balance), "tBNB. Gas price (wei)", String(gasPrice));
  if (!state.transactions.deploy) {
    ensure(await rpc.getTransactionCount({ address: sponsor, blockTag: "pending" }) === 0,
      "Use a fresh sponsor or restore its existing deployment record");
    const estimate = await rpc.estimateGas({ account: sponsor, data: creation });
    console.log("Estimated deployment gas", String(estimate));
  }
  async function confirmed(hash: Hex): Promise<TransactionReceipt> {
    const receipt = await rpc.waitForTransactionReceipt({hash, confirmations: 3, timeout: 90_000});
    ensure(receipt.status === "success" && receipt.transactionHash === hash, "Check failed or replaced tx " + hash);
    return receipt;
  }
  // Persist the deterministic transaction hash before the first send. On interrupted
  // runs resolve the same receipt. Never issue another transfer after an uncertain RPC response.
  async function step(name: string, role: Role, build: () => Promise<Request>) {
    const account = keys[role];
    if (!state.transactions[name]) {
      ensure(!state.verified, "Completed demo has a missing transaction. Verify its receipts first.");
      const request = await build();
      ensure(await rpc.getChainId() === 97, "Wrong network");
      const [nonce, estimate, price, funds] = await Promise.all([
        rpc.getTransactionCount({ address: account.address, blockTag: "pending" }),
        rpc.estimateGas({ account: account.address, ...request }),
        rpc.getGasPrice(), rpc.getBalance({ address: account.address }),
      ]);
      const gas = estimate * 13n / 10n + 10_000n;
      const value = request.value ?? 0n;
      ensure(price > 0n && price <= 200_000_000n && gas <= 8_000_000n, "Unexpected gas for " + name);
      ensure(value === 0n || (role === "sponsor" && value <= parseEther("0.0005") &&
        (request.to === accounts.triager || request.to === accounts.recipient)), "Unexpected transfer");
      ensure(gas * price + value <= funds, "Insufficient tBNB for " + name);
      const raw = await account.signTransaction({
        type: "legacy", chainId: chain.id, nonce, gas, gasPrice: price, value,
        to: request.to, data: request.data ?? "0x",
      });
      const hash = keccak256(raw);
      state.transactions[name] = hash;
      save();
      console.log(name, hash);
      ensure(await rpc.sendRawTransaction({ serializedTransaction: raw }) === hash, "Unexpected tx hash");
    }
    const receipt = await confirmed(state.transactions[name]);
    ensure(isAddressEqual(receipt.from, account.address), "Unexpected sender");
    console.log(name, "confirmed in block", String(receipt.blockNumber));
    return receipt;
  }

  async function deploy() {
    if (!state.transactions.deploy) ensure(balance >= parseEther("0.005"), "Fund sponsor with testnet gas first");
    const receipt = await step("deploy", "sponsor", async () => ({ data: creation }));
    ensure(receipt.contractAddress && isAddressEqual(receipt.contractAddress, state.vault), "Wrong deployment");
    const vault = { address: state.vault, abi } as const;
    const [owner, reviewer, currency, cap, window, policyHash, code] = await Promise.all([
      rpc.readContract({ ...vault, functionName: "owner" }),
      rpc.readContract({ ...vault, functionName: "triager" }),
      rpc.readContract({ ...vault, functionName: "token" }),
      rpc.readContract({ ...vault, functionName: "maxReward" }),
      rpc.readContract({ ...vault, functionName: "settlementWindow" }),
      rpc.readContract({ ...vault, functionName: "policyHash" }),
      rpc.getCode({ address: state.vault }),
    ]);
    ensure(isAddressEqual(owner, sponsor) && isAddressEqual(reviewer, triager) &&
      isAddressEqual(currency, token) && cap === 100_000_000n && window === 172800 &&
      policyHash === policy && code && code !== "0x", "Deployed configuration mismatch");
    console.log("Verified ProgramEscrow", state.vault);
    return vault;
  }
  return { keys, accounts, state, deploy, step, save, confirmed };
}
