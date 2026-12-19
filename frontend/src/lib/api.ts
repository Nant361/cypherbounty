import type { Address } from "viem";

export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, account?: Address, data?: unknown): Promise<T> {
  const body = data === undefined ? undefined : JSON.stringify(data);
  const response = await fetch("/api/" + path, {
    method: data === undefined ? "GET" : "POST",
    credentials: "same-origin", cache: "no-store",
    headers: { ...(account ? { "x-cb-account": account } : {}),
      ...(body && body.length > 70_000 ? { "x-cb-envelope": "large" } : {}),
      ...(data !== undefined ? { "content-type": "application/json" } : {}) },
    body,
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
export function errorLabel(error: unknown) {
  if (error instanceof Notice || error instanceof RequestError) return error.message;
  if (error instanceof Error && /rejected|denied|cancelled|4001/i.test(error.message)) {
    return "The wallet declined the request. You can try again.";
  }
  return "Could not complete the request. Check the network and try again.";
}
