# TokDock — Public Roadmap

**Mission:** Local-first AI Resource Manager for developers, maintainers, and small teams — track live quotas, measure real subscription ROI, discover zero-cost models, and protect local credentials without telemetry or cloud lock-in.

---

## Shipped Baseline — `v0.1.0`

- **26 Provider Quota Monitors & Multi-Account OAuth:** Codex, Claude, Antigravity, Cursor, Copilot, Windsurf, Gemini CLI, Grok Bot / X Subscription, Vertex AI (with unused-project collapse), OpenCode, OpenRouter, Ollama, and major API providers.
- **Encrypted Key Vault & Touch ID:** AES-256-GCM vault backed by macOS Keychain (or `0600` key file fallback), Touch ID step-up passkeys, HMAC session cookies, and outbound SSRF guard.
- **Global Privacy Mode:** One-click masking across Overview, Subscriptions, Router, Project Analytics, API Keys, and Settings.
- **Subscription & ROI Tracker:** Local metadata-only token collector (Codex, Claude, OpenCode, Antigravity, Vertex AI), Pricing Engine V2, 1-click plan confirmation, auto-confirmed free tiers, and CSV/JSON export.
- **Free AI Finder:** Provider-grouped catalog of verified zero-cost local and cloud models with rate limits and setup guides.
- **Smart Router & Budget Guard:** Deterministic model recommendation across 5 strategies + `strict_zero` / custom budget caps (UI, CLI, MCP).
- **Project Analytics:** Per-repository token & API-equivalent attribution with prompt-slug grouping and sanitized public exports.

---

## `v0.2.0` — Distribution, Zero-Friction & GitHub Polish

- [ ] **GitHub Actions CI:** Automated workflow on push and PR running `npm ci`, `npm test`, `npm run typecheck`, `npm run build`, and Gitleaks secret scanning.
- [ ] **Showcase README & Media:** Privacy-masked screenshots/GIFs of Overview, Subscriptions ROI, and Project Analytics plus a 3-command quickstart.
- [ ] **1-Click In-App OAuth Connect:** Trigger Antigravity, Grok Bot / X Subscription, and GitHub Copilot authentication directly from the **Connect Account** dialog without running CLI scripts.
- [ ] **Zero-Friction Packaging:** `npx tokdock` / Homebrew formula and prebuilt macOS Menu Bar app attached to GitHub Releases.
- [ ] **Budget Mode UI:** Expose `/api/budget` controls (`Zero Additional Cost`, `Strict €0`, custom monthly caps) directly in **Subscriptions & Costs** and **Settings**.

---

## `v0.3.0` — Grok Bot, Auto-Billing & Ecosystem Expansion

- [ ] **Full Grok Bot / X Subscription Integration:** In-app OAuth, shared pool tracking, automatic renewal/plan detection, and token collector support (aligned with Grok Builder program).
- [ ] **Zero-Manual Billing Detection:** Automatically infer purchase dates, renewal dates, and actual billed amounts from provider endpoints and improved local receipt parsing.
- [ ] **Community Provider Adapters:** Live quota/balance monitors for Cerebras, Together AI, AWS Bedrock, Azure OpenAI, and Perplexity.
- [ ] **Clean Namespace Migration:** Backward-compatible migration from `.tokenscope/` and `tokenscope_*` MCP tool names to `.tokdock/` and `tokdock_*`.

---

## `v0.4.0` — Active Routing & Agent Ecosystem

- [ ] **Optional Local OpenAI-Compatible Proxy (`127.0.0.1:4000/v1`):** Active request routing and automatic failover across subscriptions with remaining quota and verified `€0` models.
- [ ] **1-Click MCP Client Installer:** Connect TokDock's read-only MCP server to Claude Code, Codex, Cursor, Antigravity, and Windsurf directly from the UI.
- [ ] **Privacy-Safe ROI Share Card:** Exportable summary card (*"X tokens ≈ $Y API value on €Z/mo subscriptions"*) with built-in anonymization.
