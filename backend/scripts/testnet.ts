import { setup } from "./bsc-demo.ts";

async function run() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !["prepare", "deploy", "fund", "claim"].includes(mode)) throw new Error("Use prepare, deploy, fund or claim");
  const demo = await setup(mode === "prepare");
  if (mode === "prepare") return;
  await demo.deploy();
  if (mode === "fund" || mode === "claim") {
    const { runFlow } = await import("./demo-flow.ts");
    await runFlow(demo, mode === "claim");
  }
}

try {
  await run();
} catch (error) {
  // Do not print raw RPC requests, SDK contexts or accounts.
  console.error(error instanceof Error ? error.message.split("\n")[0].slice(0, 180) : "Testnet operation failed");
  process.exitCode = 1;
}
process.exit(process.exitCode ?? 0);
