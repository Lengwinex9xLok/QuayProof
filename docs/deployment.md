# Base Sepolia deployment

Status: deployed to Base Sepolia through the user's existing MetaMask wallet.

- Contract: `0x578bf404a1f1d7ba2993456d71387358cf6c500a`
- Deployment transaction: `0xfdb1d0572be401394ac8d596ba2049478c75c2e1d33cb7ad68644a840f5756d3`
- Deployer: `0xf22331ef99d96b5f89e2bbfbc41f9ba796500041`
- Chain ID: `84532`; block: `61852509`; receipt gas used: `2195841`.
- Receipt success, deployed code (9,877 bytes), and all five on-chain signer
  getters were checked through MetaMask's provider.
- Public deployment record: `deployments/base-sepolia.deployed.json`.

[Contract explorer](https://sepolia.basescan.org/address/0x578bf404a1f1d7ba2993456d71387358cf6c500a)
and [deployment transaction](https://sepolia.basescan.org/tx/0xfdb1d0572be401394ac8d596ba2049478c75c2e1d33cb7ad68644a840f5756d3).

All three jobs settled on this contract at block 61,858,605. The public
[run record](../deployments/base-sepolia.three-cases.json) includes both transaction
hashes, all 33 registered events and the three contract reads. The gate evidence
was registered at sequences 7, 31 and 26. The corresponding locks were 8, 17 and 27.

## MetaMask deployment helper

The user's existing MetaMask `Account 1` is the deployment wallet. The five
business roles use separate, newly generated demo keys; the user's wallet key is
never read, exported, or stored by this project.

```powershell
python scripts/prepare_testnet_deployment.py
python scripts/serve_deployment.py
```

Open `http://127.0.0.1:8765` in the browser that has MetaMask. Connect, switch to
Base Sepolia, check balance/gas, and review the deployment in the wallet. Final
wallet confirmation submits the transaction. The helper saves public wallet and
deployment status to `deployments/base-sepolia.wallet-status.json`.

`deployments/base-sepolia.prepared.json` contains only public role addresses,
source/artifact hashes and unsigned deployment data. The role signing material
is preserved in `.local/demo-role-wallets.json`, which is excluded from Git.
Do not delete it while using this deployment: constructor roles are immutable.
The loopback server exposes only the helper and public prepared data; it does
not serve the private directory or the rest of the workspace.

MetaMask can return error 4100 immediately after adding a new chain to an already
connected site. Disconnecting this local site and reconnecting on Base Sepolia
resolved the error in this session. See the upstream
[issue](https://github.com/MetaMask/metamask-extension/issues/47773).

## Prerequisites for a fresh deployment

- A deployment wallet with Base Sepolia test ETH for gas.
- Five different public signer addresses, in constructor order: shipping agent,
  forwarder, terminal, gate, platform. Keep control of the corresponding keys for
  the later signed workflow. Only the transaction relayer needs gas funds.
- A reachable Base Sepolia RPC. Official public endpoint: `https://sepolia.base.org`.
  Chain ID: `84532`; explorer: `https://sepolia.basescan.org`.

Do not deploy using the published private keys from `test/QuayProof.t.sol` or the
placeholder addresses below. New demo role keys must be generated for the public
testnet and kept out of source control. The constructor makes roles immutable.

## Local deployment rehearsal (no network, no broadcast)

These five addresses are placeholders for a local rehearsal only:

```powershell
.\tools\forge.exe script script/Deploy.s.sol:DeployQuayProof --use .\tools\solc-0.8.30.exe --offline --chain 84532 --sig 'run(address,address,address,address,address)' 0x0000000000000000000000000000000000001001 0x0000000000000000000000000000000000001002 0x0000000000000000000000000000000000001003 0x0000000000000000000000000000000000001004 0x0000000000000000000000000000000000001005
```

The displayed address from this command is a local simulation artifact, not a
publicly deployed contract. `--chain` selects the local EVM chain ID; it does not
select a remote RPC.

## Public testnet deployment after wallet and role setup

Using a Foundry encrypted keystore named `quayproof-testnet`, replace the role
variables with the five real public addresses. Never paste private keys into chat
or pass them as command-line arguments.

```powershell
$quayProofRoles = @($shippingAgentAddress, $forwarderAddress, $terminalAddress, $gateAddress, $platformAddress)
# First simulate against the actual RPC, without --broadcast.
.\tools\forge.exe script script/Deploy.s.sol:DeployQuayProof --use .\tools\solc-0.8.30.exe --rpc-url https://sepolia.base.org --account quayproof-testnet --sig 'run(address,address,address,address,address)' @quayProofRoles
# Then submit the deployment with the same addresses and wallet.
.\tools\forge.exe script script/Deploy.s.sol:DeployQuayProof --use .\tools\solc-0.8.30.exe --rpc-url https://sepolia.base.org --account quayproof-testnet --sig 'run(address,address,address,address,address)' @quayProofRoles --broadcast
```

Wallet creation/import and funding are prerequisites, not performed by the script.
If using MetaMask instead, prepare the unsigned deployment for user wallet signing;
this installed Forge 1.5.1 does not expose the newer `--browser` option.

After broadcast, verify the receipt status, deployed bytecode, chain ID, all five
role getters and contract address in the explorer. Record the deployment transaction
hash. Only then replay three newly signed jobs on that public contract and read
their bonuses/payables. Existing local signatures cannot be reused because EIP-712
binds the verifying contract address.

The contract is a euro-cent ledger. It does not collect or pay euros on-chain.
Deployment alone also does not run the acceptance scenarios on the public chain.

References: [Base network details](https://docs.base.org/get-started/connect-to-base),
[Foundry scripting](https://www.getfoundry.sh/forge/scripting).
