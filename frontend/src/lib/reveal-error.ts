import { Notice } from "./api";

/** An RPC failure, a refused wallet signature and a denied handle require different next steps. */
export function revealError(error: unknown) {
  if (error instanceof Notice) return error.message;
  let cause = error;
  for (let depth = 0; depth < 6 && cause && typeof cause === "object"; ++depth) {
    const { name, code, message, cause: next } = cause as Partial<Error> & { code?: unknown };
    if (code === 4001 || name === "SigningRejectedError" || name === "UserRejectedRequestError" ||
        /user (rejected|denied)|rejected by user/i.test(message ?? "")) {
      return "You declined the wallet signature. Choose Reveal to try again.";
    }
    if (/is not authorized to decrypt handle|^ACL denied$/i.test(message ?? "")) {
      return "This wallet lacks permission to decrypt this value. Check the account and reward status.";
    }
    if (/^(Reconnect|Wallet or network changed)/.test(message ?? "")) return "Reconnect your wallet on BSC Testnet.";
    cause = next;
  }
  return "Could not verify access. Check your network and retry when the Zama service is available.";
}
