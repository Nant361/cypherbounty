import type { Address } from "viem";

export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, account?: Address, data?: unknown, signal?: AbortSignal): Promise<T> {
  const body = data === undefined ? undefined : JSON.stringify(data);
  const response = await fetch("/api/" + path, {
    method: data === undefined ? "GET" : "POST",
    credentials: "same-origin", cache: "no-store",
    headers: { ...(account ? { "x-cb-account": account } : {}),
      ...(body && body.length > 70_000 ? { "x-cb-envelope": "large" } : {}),
      ...(data !== undefined ? { "content-type": "application/json" } : {}) },
    body, signal,
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== "auth/session" && account) {
      window.dispatchEvent(new CustomEvent("cb-expired", { detail: account }));
    }
    throw new RequestError(response.status, result.error || "Request failed.");
  }
  return result;
}

export class Notice extends Error {}

// viem wraps provider errors in a transaction description, often including the
// full bytecode. Only inspect error fields, never match a code inside that data.
export function walletFailure(error: unknown) {
  let cause = error;
  for (let depth = 0; depth < 8 && cause && typeof cause === "object"; depth++) {
    const { code, name, message, details, cause: next, data } = cause as Partial<Error> & {
      code?: number | string; details?: string; data?: { originalError?: unknown };
    };
    const description = [message, details].filter(text => typeof text === "string").join("\n");
    if (code === 4001 || code === "4001" || name === "UserRejectedRequestError" ||
        /\buser (rejected|denied|cancelled|canceled)\b|\brejected by (the )?user\b/i.test(description)) return "declined";
    if (name === "InsufficientFundsError" || /insufficient funds|insufficient balance for (gas|transaction)|not enough (funds|t?bnb) for gas/i.test(description)) return "gas";
    if (code === -32002 || /already pending|request (is )?pending/i.test(description)) return "pending";
    if (code === 4900 || code === 4901 || code === 4100 || name === "ChainMismatchError") return "disconnected";
    if (name === "WaitForTransactionReceiptTimeoutError") return "receipt";
    cause = next ?? data?.originalError;
  }
}

export function errorLabel(error: unknown) {
  if (error instanceof Notice || error instanceof RequestError) return error.message;
  switch (walletFailure(error)) {
    case "declined": return "The wallet declined the request. You can try again.";
    case "gas": return "Not enough tBNB for gas. Add testnet BNB to this wallet on BSC Testnet, then check your gas balance.";
    case "pending": return "A request is already pending. Finish it in your wallet before continuing.";
    case "disconnected": return "Reconnect the selected wallet on BSC Testnet (chain 97) and check its activity.";
    case "receipt": return "Confirmation is taking longer than expected. Check the existing transaction before sending another one.";
  }
  return "Could not complete the request. Check the network and try again.";
}
