# Local MCP Server & Agent Integrations (`docs/MCP-AND-AGENTS.md`)

TokDock provides a **strictly read-only, local `stdio` MCP server** (`scripts/mcp-server.ts`) so coding agents can inspect usage, ROI, free-tier alternatives, budget caps, and model routing recommendations without accessing secrets, `.env` files, or prompt transcripts.

## 1. Exposed Read-Only MCP Tools

| Tool | Description | Privacy Mode |
|---|---|---|
| `tokenscope_get_usage_summary` | Token totals, pricing coverage %, top models & providers | Masks account labels/paths |
| `tokenscope_get_roi_report` | Real spend, estimated API equivalent, theoretical delta, renewals | Masks emails & account IDs |
| `tokenscope_find_free_models` | Zero-cost cloud & local Ollama models with RPM/TPM/RPD & commercial terms | Public catalog |
| `tokenscope_recommend_model` | Deterministic Smart Router recommendation (`strictZeroCostGuard` aware) | Zero inference calls |
| `tokenscope_get_project_analytics` | Per-project token & API equivalent attribution | Strips home paths if `publicSafe` or Privacy Mode |
| `tokenscope_get_budget_status` | Global & per-project budget evaluation + Strict Zero Cost status | Read-only |
| `tokenscope_get_live_quotas` | Current provider quota windows and reset times | Read-only |

## 2. Client Configuration (`stdio`)

```json
{
  "mcpServers": {
    "tokenscope": {
      "command": "npx",
      "args": ["tsx", "/path/to/TokDock/scripts/mcp-server.ts"]
    }
  }
}
```

Compatible with Claude Desktop, Codex CLI, Cursor, and Antigravity local MCP configurations.
