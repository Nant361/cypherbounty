import { setTimeout as delay } from "node:timers/promises";
import { node } from "@zama-fhe/sdk/node";
import {
  createWalletClient, encodeFunctionData, isAddressEqual, parseEther, parseEventLogs, zeroHash,
  type Hex, type TransactionReceipt,
} from "viem";
import { bscTestnet as chain } from "viem/chains";
import { awardConsentTypedData, createEscrow, parseAmount, programEscrowAbi as abi } from "../packages/chain/src/index.ts";
import { assets, ensure, rpc, setup, token, transport, usdc } from "./bsc-demo.ts";

type Demo = Awaited<ReturnType<typeof setup>>;
type Client = ReturnType<typeof createEscrow>;
const funding = "100";
const deposit = parseAmount(funding);
const operations = { Fund: 1, Reserve: 2, Claim: 3 } as const;
type Operation = keyof typeof operations;

async function waitForZama<T>(action: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (attempt === 6) throw error;
      console.log("Waiting for Zama", attempt, error instanceof Error ? error.name : "pending");
      await delay(5000);
    }
  }
}

async function finalize(demo: Demo, client: Client, op: Operation, receipt: TransactionReceipt) {
  const { state, step } = demo;
  const id = op === "Fund" ? zeroHash : state.awardId;
  const logs = (tx: TransactionReceipt) => tx.logs.filter(l => isAddressEqual(l.address, state.vault));
  const requested = parseEventLogs({ abi, logs: logs(receipt), eventName: "Requested", strict: true });
  ensure(requested.length === 1, "Expected one Requested event");
  const request = requested[0].args;
  ensure(request.operation === operations[op] && request.awardId === id, "Wrong operation in receipt");
  const finished = await step("finalize" + op, "sponsor", async () => {
    const pending = await client.readPending();
    ensure(pending && pending.id === request.id && pending.operation === op &&
      pending.awardId === id && pending.handle === request.result, "Check current pending ID and Finalized event");
    return waitForZama(() => client.prepareFinalization(request.id));
  });
  const done = parseEventLogs({ abi, logs: logs(finished), eventName: "Finalized", strict: true });
  ensure(done.length === 1 && done[0].args.id === request.id &&
    done[0].args.operation === operations[op] && done[0].args.awardId === id &&
    done[0].args.outcome === 1, op + " did not settle in full. Inspect state before taking further action.");
  console.log(op, "successful, signed outcome checked by escrow");
}

function connect(demo: Demo, role: "sponsor" | "recipient", escrow = demo.state.vault) {
  return createEscrow({
    escrow, publicClient: rpc,
    walletClient: createWalletClient({ chain, account: demo.keys[role], transport }),
    relayer: node({ timeout: 90_000 }),
  });
}

async function checkAmount(client: Client, handle: Hex, expected: bigint, label: string) {
  const amount = handle === zeroHash ? 0n : await waitForZama(() => client.decryptAmount(handle));
  ensure(amount === expected, "Private balance mismatch for " + label);
  console.log("Private amount matches:", label);
}

export async function runFlow(demo: Demo, full: boolean) {
  const { accounts: { sponsor }, state, step } = demo;
  const vault = { address: state.vault, abi } as const;
  // Later web awards can change the recipient's balance and the available budget.
  // On replay, verify the immutable transfer and settlement for this award only.
  if (state.verified) {
    const { awardId, transactions } = state;
    ensure(transactions.claim && transactions.finalizeClaim, "Missing original payment receipts");
    const award = { ...vault, args: [awardId] } as const;
    const [claimed, settled, recipient, status, paid] = await Promise.all([
      demo.confirmed(transactions.claim), demo.confirmed(transactions.finalizeClaim),
      rpc.readContract({ ...award, functionName: "recipientOf" }),
      rpc.readContract({ ...award, functionName: "statusOf" }),
      rpc.readContract({ ...award, functionName: "awardTransferred" }),
    ]);
    ensure(status === 6 && isAddressEqual(recipient, demo.accounts.recipient) &&
      isAddressEqual(claimed.from, recipient), "Wrong payment status or recipient");
    const logs = (tx: TransactionReceipt) => tx.logs.filter(log => isAddressEqual(log.address, state.vault));
    const requested = parseEventLogs({ abi, logs: logs(claimed), eventName: "Requested" });
    const finished = parseEventLogs({ abi, logs: logs(settled), eventName: "Finalized" });
    ensure(requested.length === 1 && finished.length === 1 && requested[0].args.operation === operations.Claim &&
      requested[0].args.awardId === awardId && requested[0].args.id === finished[0].args.id &&
      finished[0].args.operation === operations.Claim && finished[0].args.awardId === awardId &&
      finished[0].args.outcome === 1, "Wrong original settlement");
    const researcher = connect(demo, "recipient");
    try { await checkAmount(researcher, paid, amount, "original payment"); }
    finally { researcher.dispose(); }
    console.log("Original award already paid. Current wallet and escrow totals can include later activity.");
    return;
  }
  const owner = connect(demo, "sponsor");
  try {
    await step("mint", "sponsor", async () => ({
      to: usdc, data: encodeFunctionData({ abi: assets, functionName: "mint", args: [sponsor, deposit] }),
    }));
    await step("approve", "sponsor", async () => ({
      to: usdc, data: encodeFunctionData({ abi: assets, functionName: "approve", args: [token, deposit] }),
    }));
    await step("wrap", "sponsor", async () => ({
      to: token, data: encodeFunctionData({ abi: assets, functionName: "wrap", args: [sponsor, deposit] }),
    }));
    const allow = async (expiry: number) => ({
      to: token, data: encodeFunctionData({ abi: assets, functionName: "setOperator", args: [state.vault, expiry] }),
    } as const);
    if (!state.transactions.fund) {
      await step("operator", "sponsor", async () => allow(Number((await rpc.getBlock()).timestamp) + 1800));
      ensure(await rpc.readContract({ address: token, abi: assets, functionName: "isOperator",
        args: [sponsor, state.vault] }), "Operator expired or inactive");
    }
    const receipt = await step("fund", "sponsor", () => owner.prepareFunding(funding));
    await step("revoke", "sponsor", () => allow(0));
    ensure(!await rpc.readContract({ address: token, abi: assets, functionName: "isOperator",
      args: [sponsor, state.vault] }), "Operator still active");
    await finalize(demo, owner, "Fund", receipt);
    ensure(await rpc.readContract({ ...vault, functionName: "phase" }) === 1, "Program must be Open");
    if (!state.transactions.reserve) {
      await checkAmount(owner, await rpc.readContract({ ...vault, functionName: "available" }),
        deposit, "available after deposit");
    }
    if (full) await payReward(demo, owner);
  } finally {
    owner.dispose();
  }
}

const reward = "40";
const amount = parseAmount(reward);
async function payReward(demo: Demo, owner: Client) {
  const { accounts: { triager, recipient }, state, keys, step } = demo;
  const { vault: address, awardId } = state;
  const vault = { address, abi } as const;
  const status = () => rpc.readContract({ ...vault, functionName: "statusOf", args: [awardId] });
  const readBalance = () => rpc.readContract({
    address: token, abi: assets, functionName: "confidentialBalanceOf", args: [recipient],
  });
  const researcher = connect(demo, "recipient");
  const wallet = connect(demo, "recipient", token);
  try {
    if (!state.transactions.claim) {
      await checkAmount(wallet, await readBalance(), 0n, "recipient before payment");
    }
    await step("triagerGas", "sponsor", async () => ({ to: triager, value: parseEther("0.0001") }));
    await step("claimGas", "sponsor", async () => ({ to: recipient, value: parseEther("0.0005") }));
    await step("authorize", "triager", async () => {
      const deadline = (await rpc.getBlock()).timestamp + 1800n;
      const consent = { awardId, recipient, nonce: 1n, deadline };
      const signature = await keys.recipient.signTypedData(awardConsentTypedData(address, consent));
      return { to: address, data: encodeFunctionData({
        abi, functionName: "authorizeAward", args: [awardId, recipient, consent.nonce, deadline, signature],
      }) };
    });
    ensure(isAddressEqual(await rpc.readContract({
      ...vault, functionName: "recipientOf", args: [awardId],
    }), recipient), "Unexpected authorized recipient");
    const reservation = await step("reserve", "sponsor", async () => {
      ensure(await status() === 1, "Award must be Eligible");
      return owner.prepareReservation(awardId, reward);
    });
    await finalize(demo, owner, "Reserve", reservation);
    await checkAmount(researcher, await rpc.readContract({
      ...vault, functionName: "awardAmount", args: [awardId],
    }), amount, "recipient award");
    const claim = await step("claim", "recipient", async () => {
      ensure(await status() === 4, "Award must be Reserved");
      return { to: address, data: encodeFunctionData({ abi, functionName: "claim", args: [awardId] }) };
    });
    await finalize(demo, owner, "Claim", claim);
    ensure(await status() === 6 && await owner.readPending() === null, "Claim not Paid or escrow busy");
    await checkAmount(researcher, await rpc.readContract({
      ...vault, functionName: "awardTransferred", args: [awardId],
    }), amount, "actual payout");
    await checkAmount(wallet, await readBalance(), amount, "recipient token balance after claim");
    await checkAmount(owner, await rpc.readContract({ ...vault, functionName: "available" }),
      deposit - amount, "remaining available budget");
    state.verified = true;
    demo.save();
    console.log("Paid. Recipient and escrow amounts checked with separate Zama permits.");
  } finally {
    researcher.dispose();
    wallet.dispose();
  }
}
