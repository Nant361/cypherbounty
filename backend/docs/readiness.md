# Recovery and mainnet readiness

CipherBounty is a BSC Testnet prototype on chain 97. Only synthetic reports and cUSDCMock are in scope. The site and PostgreSQL run locally. The contracts have not had an independent audit. No mainnet deployment is proposed for this release.

## Reproduce the checks

Run the [local setup](../../README.md#run-the-full-app) with Forge, Solidity 0.8.30 and the PostgreSQL client tools installed. Unset `CIPHERBOUNTY_DATABASE_URL`. The recovery tests only use randomly named temporary databases in the private local cluster.

```sh
npm run test:recovery
npm run test:web
npm run test:web:db
npm run benchmark
```

| Failure | Expected recovery | Evidence |
| --- | --- | --- |
| Relayer unavailable during a claim | The client reads the original operation and retries the proof for the same handle. It prepares a single `finalize` call. A newer operation or a completed one invalidates the request. | [SDK tests with a simulated outage](../packages/chain/src/escrow.test.ts) |
| Seven days without a signed result | The escrow keeps its pending claim. Another caller can finalize the original operation after proof service resumes. A second claim and a repeated finalization fail. The remaining 60 can be refunded after closure. | [Simulated time in the V2 test](../contracts/test/ProgramEscrowV2.t.sol) |
| Transfer moves zero or only a fraction | Preserve the outstanding balance. On V2, retry the shortfall and count only the cumulative transfer. Record opt-in earnings once after full payment. | [V2 settlement and earnings tests](../contracts/test/ProgramEscrowV2.t.sol) |
| Database loss | Restore into a second temporary database, apply migrations and compare policy, key records, assignments, reports, review history, notes, disclosure, checkpoint and public events. Reopen a signed attachment as the replacement triager. Sessions and pending login challenges must be empty. | [Restore drill](../../frontend/tests/recovery.mjs) and [assertions](../../frontend/tests/lifecycle.test.mjs) |
| RPC outage or inconsistent block | Show unavailability or mismatch, keep explorer links, and require three confirmations. Never infer payment from an EVM success flag alone. | [Receipt checks](../../frontend/tests/receipts.test.mjs), [indexer](../../frontend/tests/indexer.test.mjs) and [browser recovery](../../frontend/tests/guide.test.mjs) |

The local drill uses a synthetic archive in a temporary directory and removes it afterwards. The [timing benchmark](benchmarks.md) separately measures 20 restores between two temporary PostgreSQL clusters on one host. It also covers a burst of 20 reserved claims, simulated RPC and relayer interruptions, and a separate read-only testnet mode. Production recovery time, external backups and missing user keys remain outside these checks.

To test against public infrastructure without broadcasting transactions, run `npm run test:fork`, `npm run test:relayer` and `npm run testnet:verify:release`. The first uses a local fork with simulated FHEVM. The second obtains a new SDK proof and checks it on a fork. The last checks the existing Relay deployment and public history. If a node reports `missing trie node`, the fork requires a provider retaining the requested state. Retry on a fresh fork or override the endpoint for this command only.

```sh
FOUNDRY_RPC_ENDPOINTS='{ bnb_smart_chain_testnet = "https://bsc-testnet-rpc.publicnode.com" }' npm run test:fork
```

## Operator response

### Pending payment

1. Record the network, escrow address, transaction hash, opaque award reference and operation ID. Keep report content, signatures, secrets and decrypted values out of the incident log.
2. If the wallet submitted a transaction, use **Check receipt**. Confirm its block is canonical, read `pendingId`, `pendingOperation`, `pendingAward` and `statusOf`. Check whether another caller has already finalized it.
3. The app checks the public proof automatically for the pending operation. When ready, use **Finalize** on the same ID and confirm in the wallet. The timer starts when this tab observes the operation. The Relay comparison comes from one recorded award. A proof timeout is insufficient reason to send a second transfer. If the ID changed, refresh the view before any further action.
4. Check the final event and state. `NeedsRevision` permits a new amount on the same award. `Reserved` permits the recipient to claim. `Reconcile` on V2 means only the shortfall is due. `Paid` ends the claim. `Retry saving link` only saves the transaction pointer.
5. If the proof service remains unavailable, report the affected program as delayed and escalate to the operator. One pending fund operation blocks other fund operations in that escrow. There is no privileged proof bypass or safe forced settlement. Separate programs have separate pending slots.

### Database or key loss

1. Pause writes and preserve the affected data. Take a protected copy before a restore. Use a separate target, restricted database credentials and a trusted backup. Keep PostgreSQL off the public network.
2. Exclude login challenges and sessions from the restore. Apply migrations, reconcile the current triager, check policy commitments and match the latest checkpoint hashes to the chain. Review retention holds before resuming cleanup.
3. Run `npm run web:index` against the intended database. Compare confirmed claim references against transaction receipts. The public index can rebuild payment metadata. Reports, private notes, signed approvals and unpublished drafts require a database backup.
4. Test an authorized synthetic decryption and a denied old assignment before reopening the app. Report keys and passphrases stay with users. A lost encryption key may make an old report unrecoverable. A role rotation cannot retract downloaded plaintext.
5. For an empty-database exercise, `npm run test:web:bootstrap` imports public history twice, checks payment references and ensures no private data appears. The test needs access to BSC Testnet.

## Before any production release

| Area | Responsible role | Required evidence before real funds |
| --- | --- | --- |
| Protocol compatibility | Contract maintainer | Revalidate the network configuration, trusted protocol contracts, wrapper, decimals and operator expiry for the target network. Rebuild from the lockfile, compare ABI and bytecode and repeat settlement, fork and relayer tests against the selected versions. |
| Dependency versions | Contract maintainer | OpenZeppelin Confidential Contracts 0.5.3 declares `@fhevm/solidity` 0.11.1. This project [overrides it to 0.14.9](../../package.json). Resolve that difference or document compatibility findings from an independent review before promoting the build. |
| Contract assurance | Independent reviewer | Review access grants, allowance and operator lifecycle, signed consent, partial transfers, settlement deadlines and proof verification. Resolve findings and reproduce the final build. |
| Capacity and service interruptions | Application operator | Measure proof latency, queueing per escrow and RPC failover under realistic load. Set alert thresholds from those measurements and rehearse a prolonged outage. |
| Data protection | Application operator | Enforce a fixed HTTPS origin for SIWE, least-privilege database access, encrypted off-host backups, retention and log redaction. Measure restore time and recoverable data loss in a separate environment. |
| Program policy | Sponsor and triager | Agree on response deadlines, remediation, dispute escalation and disclosure policy before accepting reports. Review acceptance alone does not compel the sponsor to reserve funds. The contract has no arbitration function. |

Production readiness depends on those checks. The seven-day delay is simulated. Production recovery time remains unmeasured.
