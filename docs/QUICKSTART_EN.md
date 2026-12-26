# Quick Start Guide (English) — Windows Agent Control Plane v3.2

**Windows Agent Control Plane** (`windows-agent-control-plane`) is a zero-dependency Node.js 24 LTS + PowerShell infrastructure kit for remotely operating personal and office Windows 11 machines with **OpenCode Desktop/Mobile**, **MCP `2025-11-25`**, **Windows DPAPI secret vaulting**, and a **runtime Guardian plugin**.

## Architecture

```mermaid
flowchart LR
    M["OpenCode Desktop / Mobile<br/>(Text + Live Voice)"] -->|Tailscale Serve HTTPS :443| OC["OpenCode Local Service<br/>(127.0.0.1:28894)"]
    M -->|Tailscale Serve HTTPS :8443| CP["ajan-agentd Control Plane<br/>(Node 24 + node:sqlite WAL)"]
    OC --> GD["Guardian Runtime Plugin<br/>(Blocks Secrets & Catastrophic Cmds)"]
    OC -->|MCP 2025-11-25| MCP["13-Tool MCP Bridge<br/>(stdio & Streamable HTTP)"]
    MCP --> CP
    CP --> VAULT["Windows DPAPI Vault<br/>(%LOCALAPPDATA%\\secrets)"]
    CP --> FLEET["Multi-Machine Fleet UI (/panel)"]
```

## 3-Step Setup on Windows 11

```powershell
# 1. Clone the repository
git clone https://github.com/hafizbasem/windows-agent-control-plane.git
cd windows-agent-control-plane

# 2. Customize your machine profile (personal or work)
notepad profiles\personal.json

# 3. Run verification & full automated test suite (119 tests)
$tests = Get-ChildItem -Path "src\test" -Filter "*.test.mjs" | Select-Object -ExpandProperty FullName
node --test $tests
```

## Security Guarantees

- **Zero External npm Dependencies:** Eliminates supply-chain bloat in the control plane (`node:sqlite`, `node:http`, `node:crypto`).
- **Windows DPAPI (`CurrentUser`) Vault:** API tokens are encrypted at rest and never exposed to agent file-read tools.
- **Runtime Guardian (`ajan-guardian.mjs`):** Intercepts secret exfiltration attempts, `env-*.txt` reads, and catastrophic disk/OS commands even in elevated modes, logging every event to `logs/guardian.jsonl`.
- **Origin & DNS-Rebinding Protection:** Streamable HTTP `/mcp` validates `Origin` and `MCP-Protocol-Version` headers.
