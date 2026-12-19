// Fresh synthetic account and award. Only a local fork consumes the calldata.
// No private keys leave this process and no transactions are broadcast.
import { execFileSync } from "node:child_process";
import { node } from "@zama-fhe/sdk/node";
import {
  createPublicClient, createWalletClient, getContractAddress, hashTypedData, http, toHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { awardConsentTypedData, createEscrow } from "../packages/chain/src/index.ts";

const chain = bscTestnet;
const transport = http("https://bsc-testnet-dataseed.bnbchain.org");
const account = privateKeyToAccount(generatePrivateKey());
const escrow = getContractAddress({ from: account.address, nonce: 0n });
const client = createEscrow({
  publicClient: createPublicClient({ chain, transport }),
  walletClient: createWalletClient({ chain, account, transport }),
  escrow,
  relayer: node({ timeout: 90_000 }),
});
try {
  console.log("Getting a fresh BSC testnet input proof for a synthetic amount...");
  const tx = await client.prepareFunding("1.25");
  const digest = hashTypedData(awardConsentTypedData(escrow, {
    awardId: toHex(1, { size: 32 }), recipient: account.address, nonce: 1n, deadline: 1_900_000_000n,
  }));
  console.log("Verifying SDK calldata and consent digest on a local BSC testnet fork...");
  execFileSync("forge", ["test", "--threads", "1", "-vv"], {
    stdio: "inherit",
    env: {
      ...process.env, FOUNDRY_PROFILE: "relayer",
      CB_TEST_ACCOUNT: account.address, CB_TEST_VAULT: tx.to,
      CB_TEST_CALL: tx.data, CB_TEST_DIGEST: digest,
    },
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : "Zama integration check failed");
  process.exitCode = 1;
} finally {
  client.dispose();
}
// The Node WASM worker pool can outlive the SDK client. This one-shot script
// has finished both the awaited relayer request and synchronous Forge run.
process.exit(process.exitCode ?? 0);
