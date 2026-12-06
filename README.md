# QuayProof

QuayProof is a FINTECH 564 classroom prototype for verifying container pickup reassignments. It lets a shipping agent check which gate record a terminal cited when it locked a pickup job, and whether that record qualifies for a bonus under the proposed rules. The demo runs on Base Sepolia and can be reviewed without a wallet.

## How it works

1. A freight forwarder signs a request to switch the pickup from Carrier A to Carrier B. The platform signs when it first receives the complete request. A relayer submits the signed messages.
2. Carrier B is authorized only after the terminal signs an acceptance and the contract confirms that the job is still unlocked. If the terminal locks the job instead, the lock can cite a matching gate record already registered on-chain, or leave the reference blank.
3. The contract freezes the lock reference. Later registrations remain visible, but cannot change which record qualified at lock time. The platform signs when it receives the valid response; the 15-minute SLA uses those two platform-attested times, not the block timestamp or the claimed arrival time.
4. In the demonstrated path, the shipping agent and terminal co-sign cancellation. The contract records the amount due in integer euro cents; it does not transfer money.

The Solidity contract verifies EIP-712 signatures against pre-registered role addresses. The relayer submits transactions but does not sign on behalf of those roles. A retry of the same request does not restart the timer; a new reassignment uses a new request ID and the current authorization version.

## Three testnet cases

The cases share one deployment. The [public run record](deployments/base-sepolia.three-cases.json) contains the transaction receipts and the amounts read at Base Sepolia block **61,858,605**.

| Simulated scenario | Gate record and job lock | Bonus | Total payable |
| --- | --- | ---: | ---: |
| Carrier A arrives | Lock #8 cites gate record #7 | €0.03 | €0.15 |
| Gate record is registered late | Lock #17 cites no record; gate record #31 is registered later | €0.00 | €0.12 |
| Carrier A is absent, but the gate signs an arrival record | Lock #27 cites gate record #26 | €0.03 | €0.15 |

The contract does not receive the scenario labels or expected amounts. The third case is intentional: a valid signature proves which key signed an arrival statement, not that the truck physically arrived.

## Inspect or reproduce the evidence

- **Evidence review** on the demo shows the recovered signers, registration order, locked references, platform SLA timestamps, and amount calculations.
- **Recompute in this browser** downloads the evidence package and runs the same verification core as the CLI on your device. The initial view shows archived evidence, not the result of a fresh browser check.
- **Verify on Base** separately compares the saved material with fresh server-side RPC reads. **Download evidence package** gives you the raw material for offline replay.

The verifier recovers **36 EIP-712 signatures** from the archived transactions, replays **33 successful registrations**, and compares the recomputed amounts with the reported contract state at the fixed block. Offline replay checks consistency of the supplied material. An online check depends on the selected RPC; neither mode establishes what physically happened at a gate.

See the [workflow diagram](docs/container-pickup-flow.pdf), [deployment record](docs/deployment.md), and [verifier guide](docs/evidence-verifier.md).

## Run locally

Use Node.js 24:

```sh
npm ci
npm run dev
npm run build
npm run test:web
npm run test:evidence
npm run evidence:verify -- --bundle test/fixtures/base-sepolia.evidence.json
```

To recheck the fixed deployment through a public RPC:

```sh
npm run evidence:verify -- --rpc https://sepolia.base.org
```

The contract lives in [contracts/QuayProof.sol](contracts/QuayProof.sol). The Foundry test `test_ThreeJobsOneDeployment` uses one deployment for all three jobs and asserts bonus / total payable of `3 / 15`, `0 / 12`, and `3 / 15` euro cents. For the Windows binaries and setup, see the [tool notes](tools/README.md).

```powershell
.\tools\forge.exe test --use .\tools\solc-0.8.30.exe --offline -vv
.\tools\forge.exe fmt --check
```

## Scope and economics

The implemented path covers initial assignment, reassignment, gate records, job locking, acceptance or refusal, response timing without outages, and co-signed cancellation. Gate-out closeout, SLA deductions for outages, cross-job deduplication of physical containers, monthly invoicing, bank payouts, and production key governance are **not implemented**. Separately registered role keys in this demo do not imply independence between organizations.

The €0.50 customer fee, €0.12 terminal base fee, up-to-€0.03 bonus per container, and processing-cost estimates are classroom assumptions. The contract records per-job amounts that could feed a monthly invoice; the prototype does not issue invoices or make payments. A conventional database given the same signed records and order can calculate the same amounts. The reason to use the testnet here is that reviewers can inspect the registration order and frozen references without asking the platform for its internal logs.

## Image credit

“Port of Long Beach” by formulanone, via [Wikimedia Commons][photo]. The resized and cropped WebP is available under [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/).

[photo]: https://commons.wikimedia.org/wiki/File:Port_of_Long_Beach_(49531439316).jpg
