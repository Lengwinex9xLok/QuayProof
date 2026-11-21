# Local Solidity test tools

The Solidity source and tests have no external library dependencies. Executables
are local tooling only and are excluded by `.gitignore`.

Downloaded from the official project releases:

- Forge archive: https://github.com/foundry-rs/foundry/releases/download/stable/foundry_stable_win32_amd64.zip
  - Only `forge.exe` was extracted into this directory.
  - Observed version: `1.5.1-stable`, commit `b0a9dd9ceda36f63e2326ce530c10e6916f4b8a2`.
- Solidity: https://github.com/ethereum/solidity/releases/download/v0.8.30/solc-windows.exe
  - Saved here as `solc-0.8.30.exe`.
  - Observed version: `0.8.30+commit.73712a01.Windows.msvc`.

Run from the repository root in PowerShell:

```powershell
.\tools\forge.exe --version
.\tools\solc-0.8.30.exe --version
.\tools\forge.exe test --use .\tools\solc-0.8.30.exe --offline -vv
.\tools\forge.exe fmt --check
```

On a machine with Foundry and Solidity 0.8.30 already installed, `forge test -vv`
uses the existing `foundry.toml`. No RPC, deployment, wallet funds, npm install,
or private production keys are needed. All keys in the test are disposable.
