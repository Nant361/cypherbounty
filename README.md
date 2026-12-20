# CipherBounty

[Judge guide](frontend/docs/judges.md) · [Testnet evidence](backend/docs/testnet.md) · [Mainnet readiness](backend/docs/readiness.md) · [Bahasa Indonesia](README.id.md)

A large bug bounty can signal the severity of a finding before a fix ships. CipherBounty lets customers fund a program, reserve a reward and pay a researcher without putting the amount in a public escrow event. Anyone can check the payment outcome.

The [V2 escrow](backend/contracts/src/ProgramEscrowV2.sol) uses Zama fully homomorphic encryption (FHE) to check that a proposed reward is positive, within the program limit and covered by the **encrypted** balance. An invalid request reserves zero. The customer can revise it on the same award. A separate OpenPGP envelope protects the technical report.

**BSC Testnet only, chain 97.** Contracts are deployed with cUSDCMock. The web app and PostgreSQL run locally. Use synthetic reports, disposable test accounts and test tokens only. The contracts have not been independently audited.

## Review without a wallet

| Evidence | What to check |
| --- | --- |
| [Relay V2](https://testnet.bscscan.com/address/0x95eac5E045B0131B9e2ae81D82e2EE1A04dA22AB) | [Top-up](https://testnet.bscscan.com/tx/0x38c2b0dae8c642ff957f3f6386be7063b9ec33385405ae8a19b463a2d1154983), [triager rotation](https://testnet.bscscan.com/tx/0x7fbefd78c06a4648cd1970043c2cb23566039d39615ee14d83ce6d3d8bf5b3d9), [claim paid](https://testnet.bscscan.com/tx/0x9dfea40f706553dead27edc31ea50ad671660cf18c316f6cbc85f3f7c5ecc84c), [opt-in earnings](https://testnet.bscscan.com/tx/0x1bb0676ab797b10bfcdb0959dba8c2a1ec0e66a76d1ec7c5250ac2e61aaf3dd6) and [refund](https://testnet.bscscan.com/tx/0x6d340d3b9baa64709025b552a2913a6dbee8e82e8a20cdda12c0f8dd49226bd1). Settled. |
| [Sandbox V1](https://testnet.bscscan.com/address/0xA2cefB955364b91a5dd725B53aD9d98bc0D02ceD) | The customer requested 70 with 60 left. [Declined](https://testnet.bscscan.com/tx/0xa663bda9799b4b2abc9254ca5b8c6ae0117843c3ab6c989c20731511714a8d22), [revised](https://testnet.bscscan.com/tx/0x74afd258da54026404822d390faa92f22cc161669c5025666ac59cc802d008ed), then [paid](https://testnet.bscscan.com/tx/0xb6ace56f92dbf0a724e493d2643a5951ac4d1f3d54736bb85cd2483f5188cb8a). |
| [V2 replay](backend/contracts/test/ProgramEscrowV2.t.sol) | A local Foundry test reproduces that rejection and revision on V2. CI compares the [displayed amounts](backend/packages/chain/demo-v2.json) against a fresh run. |
| [Lab V1](https://testnet.bscscan.com/address/0x9282869FBF95097F7821F6A2a4a1358B02C75580) | Separate program created in the browser. Its [deployment manifest](backend/packages/chain/deployments/bsc-lab.json) records the funding and payout. |

Test amounts are deliberately disclosed by the demo participants. Public receipts verify outcomes. A successful transaction can still record a declined reservation.

## Project layout

- [frontend/](frontend/) contains the Next.js pages, wallet UI and browser tests. Its `/api/*` route forwards requests to the [backend handlers](backend/server/api.ts).
- [backend/](backend/) contains the API, shared modules, Zama client, Solidity contracts and PostgreSQL migrations.

Install dependencies once and run npm commands from the repository root. The contract scripts link the shared dependencies into `backend/` so Solidity keeps the same source paths as the deployed contracts. To use Forge directly, run `npm run forge:setup` first, then `cd backend` to use [foundry.toml](backend/foundry.toml).

## Run the guided demo

Use Node.js 22.13+ on the 22.x line or Node.js 24+, and npm. The overview and guided replay require no database, seed data, secrets or RPC connection. The optional **Verify receipts** button reads public BSC Testnet RPCs.

```sh
git clone https://github.com/zakyirsyaad/cypherbounty.git
cd cypherbounty
npm ci --ignore-scripts --no-audit --no-fund
npm run web:build
npm run web:start
```

1. Open [the overview](http://127.0.0.1:3097/) and compare Public, Customer, Triager and Researcher access to one sample payout.
2. Choose **Resources → [Guided demo](http://127.0.0.1:3097/demo)** to follow funding, a declined reservation, a revision and payment.
3. Try [the privacy playground](http://127.0.0.1:3097/demo/playground). Compare 60 with 60.000001, then switch between **Customer** and **Public**. The four presets replay V2 tests. Other amounts use the same arithmetic in the browser. The table below shows separate local decryption tests.
4. Open [testnet receipts](http://127.0.0.1:3097/demo#receipts) and choose **Verify receipts**. Each row links to BscScan even if an RPC is unavailable.

Choose **Explore bounties** to see the program directory. If the registry is unavailable, it shows read-only snapshots of Sandbox, Lab and Relay. Search the saved scope, inspect the rules and open a payout on BscScan. Start the full app to compare reward limits, filter by escrow version or submit a report.

![CipherBounty overview and the public view of a sample Relay payout](frontend/docs/images/overview.png)

## Run the full app

Use a second terminal at the repo root. Install PostgreSQL with `initdb`, `pg_ctl`, `pg_dump` and `pg_restore` on PATH. Run as an ordinary user on macOS or Linux. Leave `CIPHERBOUNTY_DATABASE_URL` unset for the private local cluster.

```sh
npm run web:db
npm run web:seed:lab
npm run web:seed:release
npm run web:index
```

Open [Programs](http://127.0.0.1:3097/programs). Sandbox is built in. The optional seed and index commands validate public data over RPC and import public history for Lab and Relay. They cannot recover report contents, private keys or signed-in sessions.

On the homepage, select **Log in** and choose a role. A [Researcher](http://127.0.0.1:3097/login/researcher) submits reports and claims rewards, a [Customer](http://127.0.0.1:3097/login/customer) creates and funds programs and a [Triager](http://127.0.0.1:3097/login/triager) reviews assigned submissions. Then connect your wallet and sign the login message.

**My work** shows only the active role. Use **Choose another role** to switch with the same wallet. Only a Customer session can register a new program. Managing an existing program still requires the assigned wallet. The customer is the escrow `owner`, called the sponsor in the [contract comments](backend/contracts/src/ProgramEscrowV2.sol#L11).

To run a new case, follow [the three-role exercise](frontend/docs/judges.md#try-a-new-program) with your own test wallets. This path sends testnet transactions. You can inspect the existing examples without sending any.

## Test and reproduce

Install [Foundry](https://getfoundry.sh/introduction/installation/) with Forge 1.7.1 and Solidity 0.8.30, plus Chrome for browser tests. After downloading dependencies and the compiler, the local contract suite runs offline.

| Command | Coverage |
| --- | --- |
| `npm test` | Solidity, formatting, ABI and bytecode parity, FHEVM simulation, V2 replay consistency, TypeScript SDK |
| `npm run demo:v2` | Run only the contract replay and compare its output with the walkthrough |
| `npm run test:privacy` | Compare four reservations and 24 role checks against the playground. Uses Foundry FHEVM and disposable OpenPGP keys. |
| `npm run test:web:v2` | One V2 award from browser consent to a jointly published summary. Requires the private PostgreSQL cluster, Foundry, web assets and free port 3099. |
| `npm run test:web:offline` | Check the catalog without PostgreSQL on port 3102 after a production build |
| `npm run test:web:payment` | Exercise pending proofs, resume, consent and payment status with browser fixtures on port 3097 |
| `npm run benchmark` | Measure local V2 contention, simulated service recovery and temporary database restores. See [timing results](backend/docs/benchmarks.md) for the optional live input-proof run. |
| `npm run web:types && npm run web:lint && npm run test:web` | Type checks, lint, encryption envelopes, program deployment and public receipt validation |
| `npm run test:web:guide` | Browser replay, role views, responsive layouts, accessibility and RPC failure states on port 3097 |
| `npm run test:web:roles` | Wallet routing, role selection, **My work** and all three dashboards with browser fixtures on port 3097 |
| `CB_VERIFY_LIVE=1 npm run test:web:guide` | Also check all seven public receipts over RPC |
| `npm run test:recovery` | Dump and restore a temporary database, reopen signed evidence, retry a delayed proof and check settlement once |
| `npm run test:web:db && npm run test:web:disclosure` | Isolated SQL tests and three browser sessions for publication consent. Requires a build and a free port 3098. |
| `npm run test:web:browser` | Local API, wallet changes, outage recovery, review and payout screens on port 3097 |
| `npm run test:web:lab && npm run test:web:release` | Cross-program navigation and role checks after importing Lab and Relay |
| `npm run test:web:bootstrap` | Rebuild public history twice in a fresh database using RPC |
| `npm run test:fork && npm run test:relayer` | Local testnet fork, wrapper compatibility and a fresh SDK input proof |

The tests above do not broadcast transactions. See [CI](.github/workflows/ci.yml) for the automated subset. The [judge guide](frontend/docs/judges.md) covers decryption permissions, how to reproduce each proof and limitations. Additional implementation notes in Indonesian cover [architecture](backend/docs/architecture.md), [contract operations](backend/docs/contracts.md), [the browser workflow](frontend/docs/web.md) and [recovery](backend/docs/operations.md).

[Security](SECURITY.md) · [Component origins and third-party notices](THIRD_PARTY_NOTICES.md)
