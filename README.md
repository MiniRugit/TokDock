# TokDock

Local-first dashboard for AI subscription quotas, API balances, and encrypted API keys. TokDock reads official provider endpoints and local credentials, labels every metric as `measured`, `reported`, `estimated`, or `unavailable`, and never invents a usage counter.

## Supported Providers (22)

### Subscriptions (`subscription`)
- **Codex** — ChatGPT 5h and weekly usage via local Codex CLI credentials.
- **Claude** — Claude Code OAuth 5h and weekly usage (tokens are never refreshed here).
- **Antigravity** — Cloud Code 5h and weekly quota via local token or guarded `agy` 1.1.11+ fallback.
- **Cursor** — Multi-account via local `state.vscdb` and stored Cursor API keys.
- **OpenCode Zen Free** — Local `opencode.db` measured requests plus IP-scoped estimate.
- **OpenCode Go** — Multi-account 5h rolling, weekly, and monthly quota windows.
- **Gemini CLI** — Cloud Code quota buckets via `~/.gemini/oauth_creds.json`.
- **GitHub Copilot** — Multi-account monthly entitlement via `gh auth token`, `GITHUB_TOKEN`, or `/keys`.
- **Windsurf** — Local `state.vscdb` prompt/flow credits when exposed (no browser cookie scraping).
- **Grok Bot** — Multi-account via `sand-secrets.json` (`plaintext:v1:`), Cursor session, or stored keys. Set `CURSOR_OAUTH_CLIENT_ID` in `.env.local` to enable OAuth session refresh. See `.env.example`.

### API Quotas & Credits (`api_quota`)
- **OpenRouter** — Multi-account key limits, USD credits, spending, free-model daily usage, plus remote key provisioning/rotation/revocation.
- **DeepSeek** — Multi-account USD/CNY balance (`total_balance`, `granted_balance`, `topped_up_balance`) and models.
- **APInex** — Multi-account prepaid USD balance, reserved funds, RPM plan, and models.
- **Moonshot** — Multi-account available, cash, and voucher USD balances.
- **OpenAI API** — Multi-account 30d organization costs & tokens for Admin keys (`management` role); model validation for standard keys.
- **Anthropic API** — Multi-account 30d organization cost & message token reports for Admin keys (`management` role); model validation for standard keys.
- **xAI Grok** — Multi-account prepaid team balance for Management keys (`+ Team ID`); model validation for standard keys.
- **Vertex AI** — Google Cloud Monitoring `consumer_quota` usage & limits for `aiplatform.googleapis.com` via `gcloud` ADC.
- **Groq** — Multi-account active models and `x-ratelimit-*` headers from `api.groq.com/openai/v1/models`.
- **Google AI Studio** — Multi-account key validation and model count (no public quota API exists).
- **NVIDIA NIM** — Multi-account key validation and model count (no public credit API exists).
- **Mistral** — Multi-account key validation and model count via `api.mistral.ai/v1/models`.

## Requirements

- Node.js 22+
- `sqlite3` on `PATH` for OpenCode, Cursor, and Windsurf local databases
- Optional: `agy` 1.1.11+ (Antigravity fallback), `gh` CLI (Copilot), `gcloud` CLI (Vertex AI)

## Run locally

```bash
npm install
npm run dev
```

- Open <http://127.0.0.1:4000> or <http://localhost:4000>.
- **Mac Touch ID Passkeys** require <http://localhost:4000> (browsers treat `localhost`, not `127.0.0.1`, as a WebAuthn secure context).

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run probe
npm run probe -- antigravity copilot deepseek
```

## Key Storage, macOS Keychain & Passkeys

- Stored keys are encrypted at rest with **AES-256-GCM** (AAD bound to key ID) in `.tokenscope/keys.json` (`0600`), inside `.tokenscope/` (`0700`).
- **Master key priority**:
  1. `TOKENSCOPE_MASTER_KEY` environment variable (base64 32 bytes).
  2. **macOS Keychain** (`com.tokenscope.master-key`) — automatically migrates an existing `.tokenscope/master.key` into Keychain after byte-for-byte readback verification, renaming the old file to `.tokenscope/master.key.migrated`.
  3. Private `0600` key file fallback on non-macOS or when `TOKENSCOPE_KEYCHAIN=0` / `TOKENSCOPE_DATA_DIR` is set.
- **In-place rotation & `lastRotatedAt`**: all keys track `lastRotatedAt` and support in-place secret rotation (plus remote OpenRouter rotation).
- **Mac Touch ID Passkeys (`/settings`)**: when at least one WebAuthn platform passkey is registered, revealing, rotating, revoking, or deleting keys requires Touch ID verification (15-minute signed step-up cookie).

## Local API Security & History

- Servers bind to `127.0.0.1` by default.
- `src/proxy.ts` enforces loopback host allowlists, blocks cross-site API requests, issues **HMAC-SHA256** signed `HttpOnly; SameSite=Strict` session cookies only on document requests, requires `Origin`/`Sec-Fetch-Site: same-origin` on unsafe API calls, normalizes rate limits by route category, and caps request bodies at 64 KiB.
- Outbound provider requests use a custom `node:https` client (`safeHttpsRequest`) that validates resolved IPs **at TCP connect time** to prevent DNS rebinding to private/loopback/link-local/CGNAT ranges, disables redirects, and caps responses at 2 MiB.
- Local SQLite databases and credential files are checked with `O_NOFOLLOW` to reject symlinks.
- Persistent numeric usage history is stored locally in `.tokenscope/history.json` (`0600`, 5-minute deduplication, 30-day retention) and visualized in the Dashboard's **Usage History** tab.

## License

GPL-3.0-or-later. See `LICENSE` and `NOTICE`.
