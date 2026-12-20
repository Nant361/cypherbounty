import { createPublicClient, decodeFunctionData, http, isAddressEqual, keccak256, parseEventLogs,
  type Address, type Hex, type Transaction, type TransactionReceipt } from "viem";
import { bscTestnet } from "viem/chains";
import type { createEscrow } from "@chain/src/escrow";
import { createReceiptReader, dataSeedUrl, publicNodeUrl } from "@chain/src/history";
import { assertWallet } from "./use-wallet";
import { Notice, walletFailure } from "./api";
import { chain } from "@shared/network";
import { escrowAt, operations, token, tokenAbi } from "@shared/program";
import { checkWrappingCall, underlying, wrappingState } from "./wrapping";
import type { Session } from "@/components/wallet";

export type Call = { to: Address; data: Hex };
type Client = ReturnType<typeof createEscrow>;

export async function withZama<T>(session: Session, fn: (sdk: Client) => Promise<T>, scope = session.project.address) {
  const [{ createEscrow }, { web }] = await Promise.all([import("@chain/src/escrow"), import("@zama-fhe/sdk/web")]);
  const client = createEscrow({
    publicClient: chain, walletClient: session.wallet, escrow: scope,
    relayer: web({ offloadWorker: "/fhe-worker.js", timeout: 120_000 }),
  });
  try { return await fn(client); }
  finally { client.dispose(); }
}

export async function send(session: Session, request: Call) {
  const { address, runtimeHash } = session.project;
  if (request.to !== address && request.to !== token && request.to !== underlying) throw new Notice("Unexpected contract address.");
  const [network, code] = await Promise.all([chain.getChainId(), chain.getCode({ address })]);
  if (network !== 97 || !code || keccak256(code) !== runtimeHash) throw new Notice("Cannot verify the program contract.");
  if (request.to !== address) {
    if (session.project.owner !== session.account) throw new Notice("Use the customer wallet.");
    let operator;
    if (request.to === token) {
      try { operator = decodeFunctionData({ abi: tokenAbi, data: request.data }); } catch { /* Check wrap below. */ }
    }
    if (operator?.functionName === "setOperator") {
      if (!isAddressEqual(operator.args[0],address)) throw new Notice("Unexpected operator.");
    } else {
      const call = checkWrappingCall(session.account, request.to, request.data);
      const { balance, allowance } = await wrappingState(session.account);
      if (call.functionName === "wrap" && (balance < call.args[1] || allowance !== call.args[1])) {
        throw new Notice("Check your mock balance and approve the exact amount.");
      }
    }
  }
  const gas = await chain.estimateGas({ ...request, account: session.account });
  const signer = await assertWallet(session.wallet);
  let hash: Hex;
  try {
    hash = await session.wallet.sendTransaction({
      chain: bscTestnet, account: signer, to: request.to, data: request.data, gas: gas * 13n / 10n + 10_000n,
    });
  } catch (err) {
    if (walletFailure(err)) throw err;
    throw new Notice("The wallet didn’t return a hash. Check your wallet activity before sending again.");
  }
  if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(hash)) {
    throw new Notice("The wallet returned an invalid hash. Check your wallet activity before sending again.");
  }
  return hash.toLowerCase() as Hex;
}

const readReceipt = createReceiptReader();
const transactionReaders = [publicNodeUrl, dataSeedUrl].map(url => createPublicClient({
  chain: bscTestnet, transport: http(url, { timeout: 4000, retryCount: 0 }),
}));

// A successful RPC null skips viem's transport fallback. The other provider
// can still have the original mempool entry or an older confirmed transaction.
export async function readTransaction(hash: Hex) {
  for (const client of transactionReaders) {
    const tx = await client.getTransaction({ hash }).catch(() => null);
    if (tx?.hash === hash && (tx.chainId === undefined || tx.chainId === bscTestnet.id)) return tx;
  }
}

export async function waitForReceipt(hash: Hex, recovering = false, onOriginal?: (tx: Transaction) => void) {
  // A provider can answer null for an older receipt without triggering viem's
  // transport fallback. Look up saved transactions on both providers first.
  if (recovering) {
    const receipt = await readReceipt(hash).catch(() => null);
    if (!receipt) {
      if (onOriginal) {
        const original = await readTransaction(hash);
        if (original) onOriginal(original);
      }
      throw new Notice("No receipt found yet. Check the hash on BscScan or look for a replacement in your wallet.");
    }
    const [network, tip] = await Promise.all([chain.getChainId(), chain.getBlockNumber()]);
    if (network !== bscTestnet.id) throw new Notice("Could not verify the receipt on BSC Testnet.");
    if (tip < receipt.blockNumber + 2n) {
      throw new Notice("Waiting for three confirmations. Check this transaction again in a moment.");
    }
    const block = await chain.getBlock({ blockNumber: receipt.blockNumber });
    if (block.hash !== receipt.blockHash || block.number !== receipt.blockNumber) {
      throw new Notice("This receipt is no longer on the current chain. Check again in a moment.");
    }
    return receipt;
  }
  // Capture the original nonce while the transaction is still visible in
  // the mempool. A speed-up can make the old hash disappear from both RPCs.
  if (onOriginal) {
    const mined = await chain.getTransactionReceipt({ hash }).catch(() => null);
    if (!mined || await chain.getBlockNumber().catch(() => 0n) < mined.blockNumber + 2n) {
      const original = await readTransaction(hash);
      if (original) onOriginal(original);
    }
  }
  return chain.waitForTransactionReceipt({
    hash, confirmations: 3, timeout: 90_000,
    onReplaced: ({ replacedTransaction }) => onOriginal?.(replacedTransaction),
  });
}
export function settlement(receipt: TransactionReceipt, expected: bigint, address: Address) {
  const escrow = escrowAt(address);
  const logs = receipt.logs.filter(log => isAddressEqual(log.address, escrow.address));
  const events = parseEventLogs({ logs, abi: escrow.abi, eventName: "Finalized" });
  if (events.length !== 1 || events[0].args.id !== expected) throw new Notice("Could not confirm the expected result.");
  const { operation, outcome } = events[0].args;
  if (outcome === 2) return "Partial transfer. Review the balances before taking further action.";
  if (outcome === 0) return operation === 2 ? "Reservation declined. No budget was deducted. Revise the amount." :
    operations[operation] + " failed. No tokens moved.";
  return operations[operation] + " confirmed.";
}
