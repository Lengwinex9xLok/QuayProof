"""Serve only the local wallet helper and public deployment artifacts on loopback."""

import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body, content_type="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        routes = {
            "/": (ROOT / "tools/deploy-wallet.html", "text/html; charset=utf-8"),
            "/prepared.json": (ROOT / "deployments/base-sepolia.prepared.json", "application/json"),
        }
        if self.path not in routes:
            self.reply(404, b'{"error":"not found"}')
            return
        path, content_type = routes[self.path]
        self.reply(200, path.read_bytes(), content_type)

    def do_POST(self):
        if self.path != "/record" or self.headers.get("Origin") != "http://127.0.0.1:8765":
            self.reply(403, b'{"error":"forbidden"}')
            return
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 8192:
            self.reply(400, b'{"error":"invalid size"}')
            return
        result = json.loads(self.rfile.read(length))
        allowed = {
            "status", "chainId", "deployer", "balanceWei", "transactionHash",
            "contractAddress", "blockNumber", "gasUsed", "explorer",
        }
        if not isinstance(result, dict) or set(result) - allowed or result.get("chainId") != 84532:
            self.reply(400, b'{"error":"invalid record"}')
            return
        target = ROOT / "deployments/base-sepolia.wallet-status.json"
        canonical = ROOT / "deployments/base-sepolia.deployed.json"
        if canonical.exists():
            recorded = json.loads(canonical.read_text(encoding="utf-8"))
            if not result.get("contractAddress"):
                self.reply(200, b'{"ok":true,"deploymentPreserved":true}')
                return
            if result["contractAddress"].lower() != recorded["contractAddress"].lower():
                self.reply(409, b'{"error":"different deployment already recorded"}')
                return
        target.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        if result.get("contractAddress"):
            canonical.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        self.reply(200, b'{"ok":true}')


if __name__ == "__main__":
    print("Wallet helper: http://127.0.0.1:8765 (loopback only)", flush=True)
    HTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
