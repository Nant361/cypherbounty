import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { getAddress, isAddress, type Address } from "viem";
import { db } from "./db";

import { Problem } from "./problem";
export { Problem };
export async function rateLimit(wallet: Address, action: "nonce" | "submit" | "deploy" | "receipt" | "proof" | "handoff" | "note" | "disclosure") {
  const limit = action === "submit" ? 5 : 12;
  const result = await db.query(
    `INSERT INTO request_windows AS w(wallet,action,started_at,attempts) VALUES($1,$2,now(),1)
     ON CONFLICT (wallet,action) DO UPDATE SET
       started_at=CASE WHEN w.started_at<=now()-interval '1 minute' THEN now() ELSE w.started_at END,
       attempts=CASE WHEN w.started_at<=now()-interval '1 minute' THEN 1 ELSE w.attempts+1 END
     WHERE w.started_at<=now()-interval '1 minute' OR w.attempts<$3`,
    [wallet, action, limit]);
  if (!result.rowCount) throw new Problem(429, "Too many attempts. Wait a minute and try again.");
}
export const bytes = () => randomBytes(32).toString("hex");
export const digest = (message: string) => createHash("sha256").update(message).digest("hex");
export const signature = z.string().regex(/^0x[0-9a-fA-F]{130}$/).transform(v => v as `0x${string}`);
export const walletAddress = z.string().refine(isAddress).transform(v => getAddress(v));
export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "cache-control": "private, no-store", vary: "Cookie" } });
}
export function fail(error: unknown) {
  if (error instanceof Problem) return json({ error: error.message }, error.status);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return json({ error: "Invalid request." }, 400);
  if (process.env.NODE_ENV === "development" && error instanceof Error) {
    // Never log request bodies, signatures, cookies, or RPC parameters.
    const frame = error.stack?.split("\n").find(line => /^\s+at .+backend\/server\//.test(line));
    console.warn("Sandbox service failure", error.name, frame?.trim().slice(0,160));
  }
  return json({ error: "Service unavailable. Check the network and report database, then retry." }, 503);
}

export function originFor(req: NextRequest) {
  const host = req.headers.get("host");
  const permitted = process.env.CIPHERBOUNTY_ORIGIN;
  const origin = permitted || "http://" + host;
  if (!host || (permitted ? new URL(permitted).host !== host :
      !/^(localhost|127\.0\.0\.1):3097$/.test(host)) ||
      (req.method === "POST" && req.headers.get("origin") !== origin) ||
      req.headers.get("sec-fetch-site") === "cross-site") throw new Problem(403, "Invalid request origin.");
  return origin;
}

export function cookie(res: NextResponse, origin: string, type: string, value: string, maxAge: number) {
  res.cookies.set("cb-" + type, value, {
    path: "/", httpOnly: true, secure: origin.startsWith("https://"), sameSite: "strict", maxAge,
  });
}
export const loginRole = z.enum(["researcher", "customer", "triager"]);
export type LoginRole = z.infer<typeof loginRole>;
type Session = { wallet: Address; role: LoginRole };

export function requireRole(active: LoginRole, required: LoginRole) {
  if (active !== required) throw new Problem(403, "Switch to the correct role before continuing.");
}

export async function session(req: NextRequest, origin: string, changeTo?: LoginRole): Promise<Session> {
  const secret = req.cookies.get("cb-session")?.value;
  const expected = req.headers.get("x-cb-account");
  if (secret && expected && isAddress(expected)) {
    const conditions = "WHERE digest=$1 AND origin=$2 AND expires_at>now() AND wallet=$3";
    const params = [digest(secret), origin, getAddress(expected)];
    // A role change must match the same active session and cannot extend its lifetime.
    const data = changeTo
      ? await db.query<Session>(`UPDATE sessions SET role=$4 ${conditions} RETURNING wallet,role`, [...params,changeTo])
      : await db.query<Session>(`SELECT wallet,role FROM sessions ${conditions}`, params);
    if (data.rowCount) return data.rows[0];
  }
  throw new Problem(401, "Sign in with your active wallet.");
}

export async function readBody(req: NextRequest, maxBytes = 75_000) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") {
    throw new Problem(415, "Expected JSON.");
  }
  const reader = req.body?.getReader();
  if (!reader) throw new Problem(400, "Missing body.");
  let length = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBytes) { await reader.cancel(); throw new Problem(413, "Request too large."); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}
