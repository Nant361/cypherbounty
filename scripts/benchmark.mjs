import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimBatch, failover, relayerRecovery } from "./benchmark-measures.mjs";
import { restoreDrill } from "./benchmark-restore.mjs";

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === "--live"), "Expected no options or --live");

async function contracts() {
  const pkg = async name => JSON.parse(await readFile("node_modules/" + name + "/package.json", "utf8"));
  const token = await pkg("@openzeppelin/confidential-contracts");
  const fhe = await pkg("@fhevm/solidity");
  const declared = token.peerDependencies["@fhevm/solidity"];
  const dir = await mkdtemp(join(tmpdir(), "cb-claims-"));
  try {
    const trace = execFileSync("forge", ["test", "--offline", "--isolate", "--color", "never",
      "--match-contract", "^RewardBatch$", "--match-test", "^test_ContendedClaims\\(", "-vv"],
    { encoding:"utf8", env:{ ...process.env, FOUNDRY_TEST:"contracts/benchmark",
      FOUNDRY_CACHE_PATH:join(dir,"cache"), FOUNDRY_OUT:join(dir,"out") } });
    return { token:token.version, declaredFhe:declared, installedFhe:fhe.version, ...claimBatch(trace) };
  } finally { await rm(dir, {recursive:true,force:true}); }
}

if (!args.length) {
  console.log(JSON.stringify({
    mode:"offline", node:process.version, platform:process.platform, arch:process.arch,
    simulator:await contracts(), rpcMock:await failover(), relayerMock:await relayerRecovery(),
    temporaryClusters:await restoreDrill(),
  }, null, 2));
} else {
  const { settledAward, inputProofs } = await import("./benchmark-live.mjs");
  let stage = "Relay block verification";
  try {
    const relay = await settledAward();
    stage = "synthetic Zama input proof";
    console.error("Block timings verified. Requesting one cold and 20 warm BSC Testnet input proofs sequentially.");
    const proof = await inputProofs();
    console.log(JSON.stringify({mode:"live", chainId:97, relay, proof}, null, 2));
  } catch {
    console.error("Benchmark stopped at " + stage + ". No partial distribution reported.");
    process.exitCode = 1;
  }
  // The SDK's WASM workers can outlive client disposal.
  process.exit(process.exitCode ?? 0);
}
