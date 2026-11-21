"""Prepare public deployment calldata; never access the user's MetaMask keys."""

import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CAST = ROOT / "tools" / "cast.exe"
ROLE_NAMES = ("shippingAgent", "forwarder", "terminal", "gate", "platform")


def main():
    artifact_path = ROOT / "out" / "QuayProof.sol" / "QuayProof.json"
    artifact = json.loads(artifact_path.read_text(encoding="utf-8"))
    private_path = ROOT / ".local" / "demo-role-wallets.json"
    if private_path.exists():
        wallets = json.loads(private_path.read_text(encoding="utf-8"))
    else:
        result = subprocess.run(
            [str(CAST), "wallet", "new", "--number", "5", "--json"],
            capture_output=True,
            text=True,
            check=True,
        )
        generated = json.loads(result.stdout)
        if not isinstance(generated, list) or len(generated) != 5:
            raise ValueError("Unexpected wallet generator format; no wallet data printed")
        wallets = dict(zip(ROLE_NAMES, generated))
        private_path.parent.mkdir(exist_ok=True)
        # Exclusive creation prevents accidentally overwriting the signing identities.
        with private_path.open("x", encoding="utf-8") as handle:
            json.dump(wallets, handle, indent=2)
    addresses = {role: wallets[role]["address"] for role in ROLE_NAMES}
    if len({a.lower() for a in addresses.values()}) != 5:
        raise ValueError("All five role addresses must be different")
    if any(not re.fullmatch(r"0x[0-9a-fA-F]{40}", a) for a in addresses.values()):
        raise ValueError("Invalid role address")

    constructor = "".join(a[2:].lower().zfill(64) for a in addresses.values())
    encoded = subprocess.run(
        [str(CAST), "abi-encode", "constructor(address,address,address,address,address)", *addresses.values()],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    if encoded.lower() != "0x" + constructor:
        raise ValueError("Constructor encoding disagrees with cast")
    data = artifact["bytecode"]["object"] + constructor
    source = ROOT / "contracts" / "QuayProof.sol"
    prepared = {
        "status": "prepared-not-broadcast",
        "chainId": 84532,
        "network": "Base Sepolia",
        "roleAddresses": addresses,
        "roleGetters": {role: "0x" + artifact["methodIdentifiers"][role + "()"] for role in ROLE_NAMES},
        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "artifactSha256": hashlib.sha256(artifact_path.read_bytes()).hexdigest(),
        "transaction": {"chainId": "0x14a34", "value": "0x0", "data": data},
    }
    status_path = ROOT / "deployments" / "base-sepolia.deployed.json"
    if not status_path.exists():
        status_path = ROOT / "deployments" / "base-sepolia.wallet-status.json"
    if status_path.exists():
        status = json.loads(status_path.read_text(encoding="utf-8"))
        if status.get("contractAddress") and status.get("chainId") == 84532:
            prepared["recordedDeployment"] = status
            prepared["status"] = status["status"]
    output = ROOT / "deployments" / "base-sepolia.prepared.json"
    output.parent.mkdir(exist_ok=True)
    output.write_text(json.dumps(prepared, indent=2) + "\n", encoding="utf-8")
    # Only public information leaves this script's stdout.
    print(json.dumps({"status": prepared["status"], "roleAddresses": addresses,
                      "deploymentDataBytes": (len(data) - 2) // 2,
                      "output": str(output)}, indent=2))


if __name__ == "__main__":
    main()
