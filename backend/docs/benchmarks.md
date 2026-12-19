# Timing and recovery measurements

Run from the repository root with the [project prerequisites](../../README.md#run-the-guided-demo). The offline run also needs a cached Solidity 0.8.30 compiler and PostgreSQL 14+ tools on PATH, including `psql`, `createdb`, `initdb`, `pg_ctl`, `pg_dump` and `pg_restore`. Run as an ordinary macOS or Linux user. The web app and its database can stay offline.

```sh
npm run test:benchmark
npm run benchmark
```

The [offline runner](../scripts/benchmark.mjs) prints JSON. Each row below comes from 20 observations on a single Apple Silicon Mac using Node 22.23.0, Forge 1.7.1, Solidity 0.8.30 and PostgreSQL 14.20. Times are in milliseconds. The [nearest-rank calculation](../scripts/benchmark-measures.mjs) uses the 10th and 19th sorted values. A failed assertion stops the run. These small samples are useful for reproducing behavior, with no service-level guarantee.

| Local measurement | p50 (ms) | p95 (ms) | What the clock includes |
| --- | ---: | ---: | --- |
| Claim wait | 54 | 108 | From the start of one 20-claim burst to the successful call to claim |
| Claim completion | 60 | 114 | From the same start to confirmed Paid state in Foundry |
| RPC fallback | 22.61 | 23.99 | Two synthetic 10 ms responses and decoding through the application's receipt reader |
| Relayer recovery | 26.58 | 27.36 | Failed proof request, 25 ms simulated outage, re-read and preparation of finalize calldata |
| Database recovery | 101.50 | 125.37 | New database creation, archive restore, reapplying migrations and checking contents |

### How to interpret the results

- [Claim contention](../contracts/benchmark/RewardBatch.t.sol) uses V2 and the FHEVM simulator. Funding, authorization and reservation finish before timing begins. One researcher has 20 awards in one escrow. While the first claim is pending, 19 overlapping attempts return Busy and retain their reservations. The harness retries in order as each preceding claim finalizes. It checks all 20 paid states and the final balances. Forge isolates each top-level call as a separate transaction. These elapsed times describe local execution with simulated proofs. The contract does not provide an automatic queue or this level of onchain throughput.
- [RPC and relayer tests](../scripts/benchmark-measures.mjs) use controlled failures. The first provider returns JSON-RPC null and the second returns the requested synthetic receipt. The relayer simulation reuses the pending handle and checks the exact transaction payload. The client prepares one finalization and sends nothing. For the contract's longer simulated outage and protection against repeated claims, see [recovery tests](readiness.md#reproduce-the-checks).
- [Database recovery](../scripts/benchmark-restore.mjs) creates two temporary PostgreSQL clusters on private Unix sockets on the same host. The source contains 128 synthetic reports with 4 KiB of random base64 text each. The target gets a fresh database for every trial. The test compares the payloads byte for byte, counts imported history and checks that sessions and challenges stayed out. It removes both clusters on completion. Initialization, creating the archive, off-host transfer and user key recovery are outside the measurement. The [workflow drill](../../frontend/tests/lifecycle.test.mjs) separately checks real encrypted envelopes and reopening an attachment.

## BSC Testnet measurements

```sh
npm run benchmark:live
```

The [optional runner](../scripts/benchmark-live.mjs) only uses RPC endpoints that confirmed chain 97. If a node returns no historical receipt or block it tries the other verified node. The runner checks block hashes and compares the block timestamps to the [timing fixture](../packages/chain/relay-timings.json). It then requests 21 sequential synthetic input proofs from Zama using an ephemeral account. It needs network access and can take several minutes. No transaction is signed or broadcast and no wallet from the app is used.

| SDK measurement | Samples | First call (s) | p50 (s) | p95 (s) |
| --- | ---: | ---: | ---: | ---: |
| First input after client creation | 1 | 17.796 | N/A | N/A |
| Subsequent sequential inputs | 20 | N/A | 8.767 | 11.191 |

Each observation times [prepareFunding](../packages/chain/src/escrow.ts) from the first account and chain checks through encryption, input proof retrieval and encoding the call. The first invocation is reported separately to expose start-up costs. These are observed client timings for @zama-fhe/sdk 3.9.2 on one connection. They exclude broadcasting, mining and decryption of operation results. For separate validation of SDK proof acceptance on a local fork, use [the relayer test](../scripts/check-zama.ts).

The single recorded [Relay V2 award](../packages/chain/deployments/bsc-release.json) took 129 seconds across five transactions, from authorization through finalization of the claim. The reservation and its finalization were 12 seconds apart. Claim and its finalization were 13 seconds apart. These durations include client and block delays. They cannot isolate KMS latency or predict when another claim will finish.

## Dependency coverage

OpenZeppelin Confidential Contracts 0.5.3 declares `@fhevm/solidity` 0.11.1. The [project override](../../package.json) installs 0.14.9. The offline runner reads the installed versions and exercises this combination through the [ERC7984 test token](../contracts/test/helpers/TestToken.sol) with the simulator. To check the BSC testnet wrapper separately, run [the fork tests](../contracts/fork/BscToken.t.sol).

```sh
FOUNDRY_RPC_ENDPOINTS='{ bnb_smart_chain_testnet = "https://bsc-testnet-rpc.publicnode.com" }' npm run test:fork
```

Both the V1 and V2 wrapper round trips passed on local chain 97 forks using PublicNode. They exercise testnet token bytecode with simulated FHEVM execution. A separate `npm run test:relayer` run passed the [fresh SDK proof check](../contracts/relayer/InputProof.t.sol) against the verifier on a local fork. These results cover the pinned combination and the tested workflows.

Before handling real assets, resolve the dependency mismatch or obtain an independent compatibility review, profile multiple concurrent users with real infrastructure and rehearse an off-host restore. See [the production checklist](readiness.md#before-any-production-release).
