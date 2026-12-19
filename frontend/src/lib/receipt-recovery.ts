import { isAddress, isAddressEqual, keccak256, type Address, type Hex, type Transaction, type TransactionReceipt } from "viem";
import { Notice } from "./api";

export type PendingTransaction = {
  tx: Hex; finish?: bigint; to?: Address; inputHash?: Hex; nonce?: number; sentAt?: number;
};
const hashPattern = /^0x[0-9a-f]{64}$/;

// Older browsers saved only a hash and optional finalization ID. Keep the
// original hash first. Never retain calldata, a wallet signature or an amount.
export function serializePending({ tx, finish, to, inputHash, nonce, sentAt }: PendingTransaction) {
  return [tx, finish, to, inputHash, nonce, sentAt].join(":");
}

export function parsePending(value: string | null): PendingTransaction | undefined {
  if (!value) return;
  const [tx, id, to, inputHash, nonce, sentAt] = value.split(":");
  if (!hashPattern.test(tx)) return;
  const pending: PendingTransaction = { tx: tx as Hex };
  if (/^\d{1,78}$/.test(id)) pending.finish = BigInt(id);
  if (/^\d{13}$/.test(sentAt)) pending.sentAt = Number(sentAt);
  if (to && isAddress(to) && hashPattern.test(inputHash)) {
    pending.to = to;
    pending.inputHash = inputHash as Hex;
    if (/^\d+$/.test(nonce) && Number.isSafeInteger(Number(nonce))) pending.nonce = Number(nonce);
  }
  return pending;
}

function expectedTarget(pending: PendingTransaction, allowed: Address[], to: Address | null) {
  return !!to && allowed.some(address => isAddressEqual(to, address)) && (!pending.to || isAddressEqual(to, pending.to));
}

// Only learn the nonce from the original transaction, never from a counter
// estimate or the replacement supplied by the user.
export function withOriginal(pending: PendingTransaction, account: Address, allowed: Address[], original: Transaction) {
  if (original.hash !== pending.tx || !isAddressEqual(original.from, account) || !original.to ||
      !expectedTarget(pending, allowed, original.to) || original.value !== 0n ||
      !Number.isSafeInteger(original.nonce) || original.nonce < 0 ||
      (pending.nonce !== undefined && pending.nonce !== original.nonce) ||
      (pending.inputHash && pending.inputHash !== keccak256(original.input))) {
    throw new Notice("The original transaction does not match this request. Check your wallet activity.");
  }
  return { ...pending, nonce: original.nonce, to: original.to, inputHash: keccak256(original.input) };
}

export function receiptOutcome(pending: PendingTransaction, account: Address, allowed: Address[],
  receipt: TransactionReceipt, replacement?: Transaction) {
  if (!isAddressEqual(receipt.from, account) || !["success", "reverted"].includes(receipt.status)) {
    throw new Notice("Check the transaction status and the sending wallet on BscScan.");
  }
  if (receipt.transactionHash === pending.tx) {
    if (!expectedTarget(pending, allowed, receipt.to)) throw new Notice("This receipt belongs to another contract.");
    return receipt.status;
  }
  if (pending.nonce === undefined || !pending.to || !pending.inputHash) {
    throw new Notice("Neither BSC Testnet provider could verify the original nonce. Check the original hash in your wallet, then select “Check receipt” again. Actions stay paused to avoid a duplicate.");
  }
  if (!replacement || replacement.hash !== receipt.transactionHash ||
      replacement.blockHash !== receipt.blockHash || replacement.blockNumber !== receipt.blockNumber ||
      !isAddressEqual(replacement.from, account) || replacement.nonce !== pending.nonce ||
      replacement.to?.toLowerCase() !== receipt.to?.toLowerCase()) {
    throw new Notice("Use a confirmed transaction from this wallet with the same nonce as the original.");
  }
  // A successful cancellation or unrelated replacement consumes the nonce, but
  // can never count as completion of the original program action.
  if (receipt.status === "reverted") return "reverted";
  if (replacement.to && isAddressEqual(replacement.to, account) &&
      replacement.value === 0n && replacement.input === "0x") return "cancelled";
  if (!expectedTarget(pending, allowed, receipt.to) || replacement.value !== 0n ||
      keccak256(replacement.input) !== pending.inputHash) return "replaced";
  return "success";
}
