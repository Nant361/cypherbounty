import type { NextRequest } from "next/server";
import { z } from "zod";
import { createSiweMessage, verifySiweMessage } from "viem/siwe";
import { chain } from "@shared/network";
import { db } from "./db";
import { bytes, cookie, digest, json, loginRole, Problem, rateLimit, session, signature, walletAddress } from "./request";

export async function authenticate(req: NextRequest, origin: string, route: string, body: unknown) {
  // SIWE assumes HTTPS if the scheme is omitted, including on an HTTP loopback site.
  const { host: domain, protocol } = new URL(origin);
  const scheme = protocol.slice(0, -1);
  const previous = req.cookies.get("cb-session")?.value;
  if (route === "auth/role") {
    const { role } = z.strictObject({ role: loginRole }).parse(body);
    return json(await session(req, origin, role));
  }
  if (route === "auth/logout") {
    const wallet = walletAddress.parse(req.headers.get("x-cb-account"));
    // A late disconnect from the old wallet must not clear a newer sign-in.
    if (previous) await db.query("DELETE FROM sessions WHERE digest=$1 AND origin=$2 AND wallet=$3",
      [digest(previous), origin, wallet]);
    return json({ ok: true });
  }
  if (route === "auth/nonce") {
    const { address } = z.strictObject({ address: walletAddress }).parse(body);
    await rateLimit(address, "nonce");
    const secret = bytes(), nonce = bytes().slice(0,32);
    const expirationTime = new Date(Date.now() + 300_000);
    const message = createSiweMessage({
      address, chainId: 97, scheme, domain, version: "1", uri: origin, nonce, expirationTime,
      statement: "Sign in to CipherBounty to manage your private test reports. No transaction or token approval.",
    });
    await db.query("DELETE FROM challenges WHERE expires_at <= now()");
    await db.query("DELETE FROM sessions WHERE expires_at <= now()");
    await db.query("DELETE FROM request_windows WHERE started_at < now()-interval '1 hour'");
    await db.query("INSERT INTO challenges(digest,wallet,nonce,message,origin,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
      [digest(secret), address, nonce, message, origin, expirationTime]);
    const res = json({ message });
    cookie(res, origin, "challenge", secret, 300);
    return res;
  }
  if (route !== "auth/verify") throw new Problem(404, "Unknown action.");
  const proof = z.strictObject({ signature, role: loginRole }).parse(body);
  const token = req.cookies.get("cb-challenge")?.value ?? "";
  const challenge = (await db.query(
    "DELETE FROM challenges WHERE digest=$1 AND origin=$2 AND expires_at>now() RETURNING wallet,nonce,message",
    [digest(token), origin])).rows[0];
  if (!challenge || !await verifySiweMessage(chain, {
    message: challenge.message, signature: proof.signature, address: challenge.wallet,
    scheme, domain, nonce: challenge.nonce, chainId: 97,
  })) throw new Problem(401, "Signature invalid or expired. Request a new sign-in.");
  if (previous) await db.query("DELETE FROM sessions WHERE digest=$1", [digest(previous)]);
  const secret = bytes();
  await db.query("INSERT INTO sessions(digest,wallet,origin,expires_at,role) VALUES($1,$2,$3,now()+interval '1 hour',$4)",
    [digest(secret), challenge.wallet, origin, proof.role]);
  const res = json({ wallet: challenge.wallet, role: proof.role });
  cookie(res, origin, "challenge", "", 0);
  cookie(res, origin, "session", secret, 3600);
  return res;
}
