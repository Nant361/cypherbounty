import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "@playwright/test";
import { hexToString, isAddressEqual } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { button, connect, injectWallet, launch, origin } from "./browser.mjs";
import { accessible, layout, screenshot } from "./checks.mjs";
import { sandbox } from "../../backend/shared/program.ts";
import { checkChallenge, signInError } from "../src/lib/sign-in.ts";

test("a wallet signs in once for all three role entry points and keeps only assigned tools",async t=>{
  const browser = await launch();
  t.after(()=>browser.close());
  const context = await browser.newContext({viewport:{width:390,height:844},reducedMotion:"reduce"});
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const account = privateKeyToAccount(generatePrivateKey());
  const signatures = [];
  await injectWallet(page,account.address,async (method,[hex,from])=>{
    assert.equal(method,"personal_sign");
    assert.ok(isAddressEqual(account.address,from));
    const message = hexToString(hex);
    assert.ok(message.startsWith(origin+" wants you to sign in with your Ethereum account:"));
    signatures.push(method);
    return account.signMessage({message});
  });
  await page.goto(origin+"/login");
  const choices = page.getByRole("navigation",{name:"Choose a role"});
  await choices.waitFor();
  assert.equal(await button(page,"Browser wallet").count(),0);
  assert.equal(await button(page,"Connect wallet").count(),0);
  await choices.getByRole("link",{name:/^Customer/}).click();
  await page.waitForURL(origin+"/login/customer");
  await button(page.locator("main"),"Browser wallet").click();
  await page.getByRole("heading",{level:1,name:"Log in as Customer"}).waitFor();
  await page.getByRole("heading",{level:2,name:"Confirm your wallet"}).waitFor();
  await layout(page);
  await accessible(page);
  await screenshot(page,"customer-signature");
  await button(page.locator("main"),"Sign in").click();
  await page.getByRole("heading",{name:"No programs yet"}).waitFor();
  await page.getByRole("link",{name:"Choose another role"}).click();
  await page.getByRole("link",{name:/^Triager/}).click();
  await page.getByRole("heading",{name:"No triage assignments"}).waitFor();
  await page.getByRole("link",{name:"Choose another role"}).click();
  await page.getByRole("link",{name:/^Researcher/}).click();
  await page.getByRole("navigation",{name:"Researcher tools"}).waitFor();
  assert.deepEqual(signatures,["personal_sign"]);
  await page.locator(".wallet-btn").click();
  await button(page,"Disconnect").click();
  await page.getByRole("heading",{name:"Log in to continue"}).waitFor();
  await button(page.locator("main"),"Choose role").waitFor();
  assert.equal(await button(page,"Browser wallet").count(),0);
});

test("local SIWE session checks, private views, single-use challenge and logout", async t => {
  const client = await request.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  t.after(() => client.dispose());
  const account = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const headers = { "x-cb-account": account.address };
  const query = () => client.get("/api/reports?view=mine", { headers });
  const scoped = "/api/programs/" + sandbox.address.toLowerCase();
  const catalog = await (await client.get("/api/programs")).json();
  assert.ok(catalog.some(item => item.address === sandbox.address));
  assert.ok(catalog.every(item => !("ciphertext" in item || "signature" in item || "awardId" in item)));
  assert.equal((await client.get("/api/programs/unknown")).status(),404);
  assert.equal((await client.post("/api/programs",{headers,data:{}})).status(),401);
  assert.equal((await client.get(scoped+"/reports?view=mine",{headers})).status(),401);
  const challenge = "/api/auth/nonce", verify = "/api/auth/verify";
  const data = { address: account.address };
  assert.equal((await query()).status(), 401);
  assert.equal((await client.get("/api/dashboard",{headers})).status(),401);
  assert.equal((await client.post(challenge, { data, headers: { Origin: "http://localhost:3097" } })).status(), 403);
  assert.equal((await client.post(challenge, { data: "invalid content type" })).status(), 415);
  const response = await client.post(challenge, { data });
  assert.equal(response.status(), 200);
  const snapshot = await client.storageState();
  const challengeCookie = snapshot.cookies.find(c => c.name === "cb-challenge");
  assert.ok(challengeCookie?.httpOnly && challengeCookie.sameSite === "Strict");
  const { message } = await response.json();
  assert.ok(message.startsWith(origin + " wants you to sign in with your Ethereum account:\n" + account.address));
  assert.ok(message.includes("URI: " + origin + "\nVersion: 1\nChain ID: 97\n"));
  const site = new URL(origin);
  checkChallenge(message, account.address, site);
  assert.throws(() => checkChallenge(message.replace(/^http:\/\//,""), account.address, site));
  assert.throws(() => checkChallenge(message, other.address, site));
  assert.throws(() => checkChallenge(message, account.address, new URL("http://localhost:3097")));
  const signed = { signature: await account.signMessage({ message }) };
  const verified = await client.post(verify, { data: signed });
  assert.equal(verified.status(), 200);
  assert.equal((await verified.json()).wallet, account.address);
  const replay = await request.newContext({ baseURL: origin, storageState: snapshot });
  t.after(() => replay.dispose());
  assert.equal((await replay.post(verify, { headers: { Origin: origin }, data: signed })).status(), 401);

  const session = await client.storageState();
  const cookie = session.cookies.find(c => c.name === "cb-session");
  assert.ok(cookie?.httpOnly && cookie.sameSite === "Strict");
  const mine = await query();
  assert.equal(mine.status(), 200);
  assert.match(mine.headers()["cache-control"], /no-store/);
  assert.deepEqual(await mine.json(), []);
  const dashboard = await client.get("/api/dashboard",{headers});
  assert.match(dashboard.headers()["cache-control"],/no-store/);
  assert.deepEqual(await dashboard.json(),[]);
  assert.equal((await client.get("/api/dashboard",{headers:{"x-cb-account":other.address}})).status(),401);
  assert.deepEqual(await (await client.get(scoped+"/reports?view=mine",{headers})).json(),[]);
  assert.equal((await client.post("/api/programs",{headers,data:{owner:account.address}})).status(),400);
  assert.equal((await client.post(scoped+"/receipts",{headers,data:{outcome:"Paid"}})).status(),400);
  assert.equal((await client.post(scoped+"/keys/approve",{headers,data:{}})).status(),403);
  for (const view of ["inbox", "funding"]) {
    assert.equal((await client.get("/api/reports?view=" + view, { headers })).status(), 403);
  }
  assert.equal((await client.get("/api/reports?view=mine", { headers: { "x-cb-account": other.address } })).status(), 401);
  assert.equal((await client.post("/api/reports", { headers, data: { title: "Plaintext is not accepted" } })).status(), 400);
  assert.equal((await client.post("/api/reports", { headers, data: { ciphertext: "a".repeat(76000) } })).status(), 413);
  assert.equal((await client.post("/api/auth/logout", { headers, data: {} })).status(), 200);
  assert.equal((await query()).status(), 401);
  const result = await client.get("/api/auth/session", { headers });
  assert.deepEqual(await result.json(), { wallet: null });
});

test("sign-in failures give stage-specific guidance without echoing provider data", () => {
  const raw = "private request details";
  for (const [code,expected] of [
    [4001,/declined/],[-32002,/pending/],[4100,/Reconnect/],[4900,/BSC Testnet/],
    [4901,/BSC Testnet/],[4200,/personal_sign/],[-32601,/personal_sign/],[-32603,/Unlock/],
  ]) {
    const text = signInError(new Error("Wallet request failed", {cause:{code,message:raw}}),"signature");
    assert.match(text,expected);
    assert.ok(!text.includes(raw));
  }
  assert.match(signInError(new Error(raw),"challenge"),/start sign-in/);
  assert.match(signInError(new Error(raw),"verification"),/verify the signature/);
  assert.match(signInError(new Error(raw),"session"),/cookies/);
});

test("Workspace retries a pending signature with a fresh origin-bound message and checks the session", async t => {
  const browser = await launch();
  t.after(()=>browser.close());
  const context = await browser.newContext({viewport:{width:1280,height:850},reducedMotion:"reduce"});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const account = privateKeyToAccount(generatePrivateKey());
  const main = page.locator("main");
  const sign = button(main,"Sign in");
  const nonces = new Set();
  let verified = 0;
  page.on("request",r=>{ if (r.url()===origin+"/api/auth/verify") verified++; });
  await injectWallet(page,account.address,async (method,[hex,from])=>{
    assert.equal(method,"personal_sign");
    assert.ok(isAddressEqual(from,account.address));
    const message = hexToString(hex);
    const fields = parseSiweMessage(message);
    const site = new URL(page.url());
    assert.ok(fields.uri === site.origin && validateSiweMessage({
      scheme:site.protocol.slice(0,-1),domain:site.host,chainId:97,address:account.address,message:fields,
    }));
    assert.ok(fields.nonce && !nonces.has(fields.nonce));
    nonces.add(fields.nonce);
    if (nonces.size===1) throw new Error("Request already pending");
    return account.signMessage({message});
  });
  await connect(page,"/workspace");
  await button(page,"Dark mode").click();
  await sign.click();
  await main.getByRole("alert").filter({hasText:/pending/}).waitFor();
  assert.equal(verified,0);
  await layout(page);
  await accessible(page);
  await screenshot(page,"pending-signature");
  await sign.click();
  await main.getByText("Researcher wallet",{exact:true}).waitFor();
  assert.equal(nonces.size,2);
  assert.equal(verified,1);
  assert.equal(await main.getByRole("alert").count(),0);
  await page.reload();
  await main.getByText("Researcher wallet",{exact:true}).waitFor();
  await screenshot(page,"workspace-signed-in");
  await page.locator(".wallet-btn").click();
  await button(page,"Disconnect").click();
  await main.getByText("Log in to continue",{exact:true}).waitFor();
  // A verified response alone must not unlock a private page if the session cookie is missing.
  await page.route(origin+"/api/auth/session",route=>route.fulfill({json:{wallet:null}}));
  await connect(page,"/workspace");
  await sign.click();
  await main.getByRole("alert").filter({hasText:/cookies/}).waitFor();
  assert.equal(verified,2);
  assert.equal(await main.getByText("Researcher wallet",{exact:true}).count(),0);
  await page.locator(".wallet-btn").click();
  await button(page,"Disconnect").click();
  await main.getByText("Log in to continue",{exact:true}).waitFor();
});
