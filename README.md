# TokDock

**Local-first AI subscription, quota, ROI, and encrypted API key control center.**

TokDock monitors live rate limits and balances across **26 AI providers**, calculates the real API-equivalent value of your subscriptions from local logs, helps you find zero-cost models, and keeps all credentials encrypted on your machine with zero telemetry or cloud lock-in.

---

## Key Features

- **AI Quota & Subscription Monitor (`/`)**: Real-time 5-hour, weekly, and monthly quota windows with exact reset day/time, multi-account OAuth support, Vertex AI unused-project collapse, and `measured` / `reported` / `estimated` / `unavailable` data-quality labels.
- **Subscriptions & ROI Tracker (`/subscriptions`)**: Automatically detects active plans, infers standard pricing/renewal dates, auto-confirms `$0` free tiers, and compares your actual monthly spend against the theoretical API cost of your local token usage.
- **Project Analytics (`/projects`)**: Per-repository token and API-equivalent attribution (with automatic prompt-slug grouping and sanitized Markdown/JSON exports).
- **Free AI Finder (`/free-ai`)**: Provider-grouped catalog of verified zero-cost local and cloud models (OpenRouter, OpenCode, Google AI Studio, Groq, GitHub Models, Ollama, etc.) with rate limits, context windows, and setup steps.
- **Smart Model Router (`/router`)**: Deterministic model recommendation across 5 strategies (`Balanced`, `Free First`, `Subscriptions`, `Best Available`, `Local Only`) plus `€0` budget guard — zero paid inference calls.
- **Encrypted API Key Vault (`/keys`)**: AES-256-GCM encrypted key storage backed by macOS Keychain (`com.tokenscope.master-key`) and optional Touch ID passkey step-up verification.
- **Global Privacy Mode**: One-click toggle in the top bar that masks personal account labels, emails, project names, and financial figures across every page.
- **CLI, Daemon, Menu Bar & Local MCP Server**: Headless CLI (`npm run cli`), background collector daemon (`npm run daemon`), macOS Swift Menu Bar app (`menubar/`), and read-only `stdio` MCP server (`docs/MCP-AND-AGENTS.md`).

---

## Quickstart

### Requirements
- **Node.js 22+**
- **`sqlite3`** on `PATH` (for local SQLite history and OpenCode/Cursor/Windsurf databases)
- Optional: `agy` 1.1.11+ (Antigravity fallback), `gh` CLI (GitHub Copilot), `gcloud` CLI (Vertex AI)

### Install & Run
```bash
git clone https://github.com/MiniRugit/TokDock.git
cd TokDock
npm install
npm run dev
```

- Open <http://localhost:4000> (or <http://127.0.0.1:4000>).
- **Mac Touch ID Passkeys** require `http://localhost:4000` (browsers restrict WebAuthn to `localhost`, not `127.0.0.1`).

### Useful Commands
```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run probe
npm run cli -- status
```

---

## Supported Providers (26)

### Subscriptions (`subscription`)
- **Codex** — ChatGPT 5h and weekly quota windows via `~/.codex/auth.json`.
- **Claude** — Claude Code OAuth 5h and weekly usage.
- **Antigravity** — Multi-account Cloud Code 5h and weekly quota (Gemini, Claude/GPT, Argon) + `agy` fallback.
- **Cursor** — Multi-account via local `state.vscdb` and stored Cursor keys.
- **OpenCode Zen Free** — Local `opencode.db` measured usage + free-tier status.
- **OpenCode Go** — Multi-account 5h rolling, weekly, and monthly quota windows.
- **Gemini CLI** — Cloud Code quota buckets via `~/.gemini/oauth_creds.json`.
- **GitHub Copilot** — Multi-account monthly entitlement via `gh auth token`, `GITHUB_TOKEN`, or `/keys`.
- **Windsurf** — Local `state.vscdb` prompt/flow credits when exposed.
- **Grok Bot / X Subscription** — Unified X Subscription & Grok Build pool via OAuth, `sand-secrets.json`, or stored keys.

### API Quotas, Balances & Local Runtimes (`api_quota`)
- **OpenRouter** — Multi-account limits, USD credits, free-model daily usage, plus remote key provisioning/rotation/revocation.
- **DeepSeek** — Multi-account USD/CNY balances and models.
- **APInex** — Multi-account prepaid USD balance, reserved funds, RPM plan, and models.
- **Moonshot** — Multi-account available, cash, and voucher USD balances.
- **OpenAI API** — 30d organization costs & tokens for Admin keys; model validation for standard keys.
- **Anthropic API** — 30d organization costs & message token reports for Admin keys; model validation for standard keys.
- **xAI Grok** — Prepaid team balance for Management keys (`+ Team ID`); model validation for standard keys.
- **Vertex AI** — Multi-account GCP Cloud Monitoring 30d token consumption & spend via `gcloud` ADC.
- **Groq** — Active models and `x-ratelimit-*` headers.
- **Google AI Studio**, **NVIDIA NIM**, **Mistral**, **DeepInfra**, **Fireworks** — Multi-account key validation and model/balance inspection.
- **ElevenLabs** — Monthly character quota, remaining credits, and reset countdown.
- **Ollama** — Local runtime availability and installed models.

---

## Security & Local Storage

- **Loopback-only by default:** Servers bind to `127.0.0.1` (`src/proxy.ts` enforces host allowlists, `SameSite=Strict` HMAC-SHA256 session cookies, `Origin` checks, and 64 KiB body caps).
- **Encrypted Vault:** Keys are encrypted at rest with **AES-256-GCM** (AAD bound to key ID) in `.tokenscope/keys.json` (`0600`), inside `.tokenscope/` (`0700`). *(Migration from `.tokenscope/` to `.tokdock/` is tracked in [ROADMAP.md](./ROADMAP.md).)*
- **Master Key Priority:**
  1. `TOKENSCOPE_MASTER_KEY` environment variable (base64 32 bytes).
  2. **macOS Keychain** (`com.tokenscope.master-key`) — auto-migrates legacy key files with byte-for-byte verification.
  3. Private `0600` key file fallback on non-macOS or when `TOKENSCOPE_KEYCHAIN=0` / `TOKENSCOPE_DATA_DIR` is set.
- **Mac Touch ID Passkeys (`/settings`):** When registered, revealing, rotating, revoking, or deleting keys requires Touch ID verification.
- **SSRF & Symlink Protection:** Outbound provider calls validate resolved IPs at TCP connect time (`safeHttpsRequest`) and local SQLite/credential reads use `O_NOFOLLOW`.
- **Local SQLite Persistence:** Usage history, collected token metadata, subscriptions, and snapshot cache live locally in `.tokenscope/history.sqlite` and `.tokenscope/provider-cache.sqlite`.

---

## Documentation

- [ROADMAP.md](./ROADMAP.md) — Public milestones (`v0.2.0` – `v0.4.0`)
- [SECURITY-AUDIT.md](./SECURITY-AUDIT.md) — Security architecture and hardening audit
- [LICENSE-AUDIT.md](./LICENSE-AUDIT.md) — Dependency and third-party license audit
- [docs/MCP-AND-AGENTS.md](./docs/MCP-AND-AGENTS.md) — Local read-only MCP server setup
- [docs/USAGE-COLLECTOR.md](./docs/USAGE-COLLECTOR.md) — Local metadata-only token collector

## License

**GNU General Public License v3.0 or later (`GPL-3.0-or-later`).**  
See [LICENSE](./LICENSE) and [NOTICE](./NOTICE) for third-party attributions.
