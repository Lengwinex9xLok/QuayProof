# Verify the three Base Sepolia cases

The [live evidence viewer](https://quayproof.vercel.app/#evidence-review) and the command-line verifier use the same replay rules. A reviewer can recover the signers and calculate each settlement without a wallet. The three jobs share a contract at Base Sepolia block **61,858,605**.

## Run the verifier

From the repository root, install dependencies with Node.js 24 and `npm ci`. The first command below works offline once dependencies are installed.

```sh
npm run evidence:verify -- --bundle test/fixtures/base-sepolia.evidence.json
npm run evidence:verify -- --rpc https://sepolia.base.org
npm run test:evidence
```

Choose exactly one input: a saved package (`--bundle`) or an operator-selected endpoint (`--rpc`). Online mode needs historical state and EIP-1898 block-hash reads. Another public endpoint is `https://base-sepolia-rpc.publicnode.com`. The CLI uses the endpoint you select. Per-request timeout defaults to 15,000 ms and accepts 100–60,000 ms via `--timeout-ms`.

To save a fresh capture and repeat the check offline, use different paths for the input bundle, export and report. For example, in PowerShell:

```powershell
New-Item -ItemType Directory -Force tmp | Out-Null
npm run evidence:verify -- --rpc https://sepolia.base.org --export tmp/evidence.json --report tmp/online-report.json
npm run evidence:verify -- --bundle tmp/evidence.json --report tmp/offline-report.json
```

For machine-readable output, add `--json`. The report includes recovered signers, registration numbers, lock references, request timing and calculated amounts alongside historical contract reads. A successful run returns the following values in integer euro cents.

| Job ID | Bonus | Total payable |
| --- | ---: | ---: |
| `0x5a003aa931bf9a990dd30bd93050369de51bfe382fcbef9316d83219a6d92774` | 3 | 15 |
| `0xd7b6122fa283390d76868a5218e58e349225e15ce4d8931bff69b55cf72089ec` | 0 | 12 |
| `0xae824076c3735143265b89376edaa3dac8c9a8d2a945c6bdc46e959eb51c7507` | 3 | 15 |

## What gets checked

1. The verifier checks the chain ID, contract, block numbers and hashes against the [checkpoint](../scripts/evidence/checkpoint.json). It reconstructs each signed transaction, recomputes its hash and recovers its gas payer.
2. It decodes the two Multicall3 batches, reconstructs each EIP-712 digest and recovers 36 signatures from calldata. It checks signature length, low-s, recovery ID and role address, including both signatures on each cancellation.
3. It matches each business call to the receipt logs and checks the independent range query against both receipts. It replays 33 consecutive registrations. Range queries use chunks of at most 100 blocks and RPC requests are batched in groups of at most ten.
4. It rebuilds the carrier authorization, each request and its platform-attested receipt times, the gate records, the signed lock reference and the cancellation. A nonzero reference must identify an earlier registration for the same job, carrier and authorization version. A blank reference allows locking and refusal. If the terminal refuses on grounds of arrival, an empty reference disqualifies that refusal for the bonus. A later registration cannot change the lock. Exactly 900 seconds meets the SLA.
5. It computes the amounts first and compares them with historical contract reads. The base fee is 12 cents on co-signed cancellation and the bonus is 3 cents if the initial assignment and every reassignment qualify. An open job has zero total payable. Reads cover the deployed code, five role addresses, constants, sequence counter, jobs, requests, evidence and settlements. Online mode requests the checkpoint block hash with `requireCanonical: true` and checks the hash before and after the reads.

The [ABI](../scripts/evidence/abi.json) is checked against a fresh Solidity compilation in the evidence tests. The [raw bundle](../test/fixtures/base-sepolia.evidence.json) includes transaction inputs, receipts, block data, logs, runtime code and historical call results. The [replay model](../scripts/evidence/replay.mjs) calculates the amounts from those records. Scenario labels, simulated arrivals and expected bonuses are not inputs.

## Use the website

Expand a job under **Evidence review** to inspect its signed fields, recovered addresses, registration order, cited record, platform times and amount calculation. The initial display is an archived result. **Recompute in this browser** downloads the bundle and runs the verifier on your device. **Download evidence package** saves the same JSON for the CLI. **Verify on Base** separately checks the receipts, role addresses and settlements using the server's RPC connection.

The website needs the shared verifier modules and the committed fixture at build time. Keep both in the Vercel upload when changing exclusions. Run `npm run test:web` for the viewer and download behavior, and `npm run build` for the production bundle.

## Exit codes

| Code | Meaning |
| ---: | --- |
| 0 | Verification passed. The report identifies online or offline mode. |
| 1 | Invalid arguments or output path |
| 2 | Signature, transaction, block, log, amount or replay mismatch |
| 3 | Required evidence, receipt, file or historical read is missing |
| 4 | RPC error, timeout or unsupported historical query |

Evidence tests cover changed signatures, versions and lock references, missing co-signatures, altered block hashes and amounts, the 900/901-second boundary, late registration and an explicit reference to an older matching record. Local RPC tests exercise success, timeouts and failure without contacting a public endpoint.

## Interpreting a pass

The third case deliberately qualifies: the registered gate key signed the claim and the terminal cited it before refusing. Physical arrival remains a claim by the signer. The platform similarly attests the two receipt times used for the SLA.

Offline mode establishes internal consistency with the checkpoint. Online mode also depends on the selected RPC for receipts, historical state and the canonical chain. The verifier does not check Merkle inclusion proofs or run a consensus light client. Reviewers can repeat collection through another provider. The runtime code hash pins the deployed instance; it does not establish reproducibility from local Solidity source. This verifier targets the two recorded transactions and three known jobs.

A successful export records its capture time, base Git commit and hashes of the working files. These describe the collector's local source and may differ from a later checkout. They are unsigned provenance. RPC URLs and credentials are omitted.

Implementation references: [EIP-1898](https://eips.ethereum.org/EIPS/eip-1898), [typed-data signature recovery](https://viem.sh/docs/utilities/recoverTypedDataAddress) and [transaction serialization](https://viem.sh/docs/utilities/serializeTransaction).
