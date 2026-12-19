import { parseSiweMessage, validateSiweMessage } from "viem/siwe";
import type { Address } from "viem";
import { Notice, RequestError } from "./api";

export const progress = {
  challenge: "Preparing sign-in…",
  signature: "Confirm in wallet…",
  verification: "Verifying sign-in…",
  session: "Checking session…",
};
export type SignInStep = keyof typeof progress;

export function checkChallenge(message: string, account: Address, site: Location) {
  const fields = parseSiweMessage(message);
  if (!fields.nonce || fields.uri !== site.origin || !validateSiweMessage({
    message: fields, scheme: site.protocol.slice(0, -1), domain: site.host, address: account, chainId: 97,
  })) {
    throw new Notice("The sign-in message does not match this site, account or network, or it expired. Reload and try again.");
  }
}

export function signInError(error: unknown, step: SignInStep) {
  if (error instanceof Notice || error instanceof RequestError) return error.message;
  if (step === "challenge") return "Could not start sign-in. Check that CipherBounty is running and try again.";
  if (step === "verification") return "Could not verify the signature. Sign in again to request a new message.";
  if (step === "session") return "Could not confirm your session. Check that this site can save cookies, then sign in again.";

  // viem may wrap an injected provider's error. Never show the raw request or signature.
  let cause = error;
  for (let depth = 0; depth < 6 && cause && typeof cause === "object"; ++depth) {
    const { code, name, message, cause: next } = cause as Partial<Error> & { code?: number };
    if (code === 4001 || name === "UserRejectedRequestError" || /user (rejected|denied)|rejected by user/i.test(message ?? ""))
      return "The wallet declined the signature. Choose Sign in to try again.";
    if (code === -32002 || /already pending|request (is )?pending/i.test(message ?? ""))
      return "A request is already pending. Finish it in your wallet before trying again.";
    if (code === 4100) return "Reconnect the selected account to this site, then sign in again.";
    if (code === 4900 || code === 4901) return "Reconnect your wallet to BSC Testnet, then sign in again.";
    if (code === 4200 || code === -32601) return "This wallet cannot sign the message. Connect a wallet that supports personal_sign.";
    if (/origin mismatch|domain mismatch|secure origin|requires https/i.test(message ?? ""))
      return "Your wallet blocked this site address. Check the address in your wallet and use a supported origin.";
    cause = next;
  }
  return "Your wallet did not return a signature. Unlock it, check for pending requests and try again.";
}
