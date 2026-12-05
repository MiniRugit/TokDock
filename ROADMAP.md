# TokDock — Public & Internal Roadmap

**Mission:** Local-first AI Resource Manager for independent developers, students, maintainers, and small teams — maximize value and minimize AI costs without telemetry, cloud lock-in, or paid AI calls.

---

## Phase Overview (`v1.0.0-rc.1`)

| Phase | Title | Status | Commit | Notes |
|---|---|---|---|---|
| **MVP** | Local Dashboard, 26 Providers, Key Vault, Keychain, Touch ID | **DONE** | `57f606c`..`f67541a` | Real OAuth (Antigravity 3x, Grok Bot), Vertex AI, Keychain |
| **Phase 1** | Security Audit & Hardening (`SEC-M1..M4`, `SEC-L1..L5`) | **DONE** | `5348017` | `SECURITY-AUDIT.md`, `authTagLength: 16`, Touch ID step-up, Privacy Mode |
| **Phase 2** | License Audit & Open-Source Separation Plan | **DONE** | `4acaa21` | `LICENSE-AUDIT.md`, `OPEN-SOURCE-SEPARATION-PLAN.md`, `NOTICE` |
| **Phase 4** | Unified AI Usage Collector (SQLite Metadata-Only) | **DONE** | `4e5fb9a`, `38ac0a1` | Codex (`.jsonl` + `.jsonl.zst`), Claude, OpenCode, Antigravity protobuf, Vertex, safe backfill |
| **Pricing V2** | Unified Pricing Engine V2 & Model ID Resolver | **DONE** | `68aab0c`, `aed9987` | LiteLLM + OpenRouter + Models.dev + overrides; 92.90% live token coverage (`$606.55`) |
| **Phase 3** | Subscription & ROI Tracker (SQLite + Dashboard + Daemon + CLI) | **DONE** | `acbd38c`, `d22fc5c` | `/subscriptions`, FX/VAT, shared-pool anti-double-counting, diagnostics, `cli.ts roi` |
| **Phase 5** | Free AI Finder | **DONE** | `5b3e80a` | `/free-ai`, `/api/free-models`, RPM/TPM/RPD & commercial terms, `cli.ts free` |
| **Phase 6** | Smart Model Router (Deterministic Advisory Engine) | **DONE** | `3856856` | `/router`, `/api/router`, 5 strategies, zero inference calls, `cli.ts route` |
| **Phase 7** | Project Analytics | **DONE** | `490816f` | `/projects`, `/api/analytics/projects`, Git branch attribution, sanitized public export |
| **Phase 8** | Open Source Budget Mode & Strict Zero Cost | **DONE** | `2b3b12f` | `/api/budget`, `strict_zero` / `eur_10..50` / custom caps, router guard, `cli.ts budget` |
| **Phase 9** | Local MCP Server (`stdio`) & Agent Integrations | **DONE** | `ec82bc9` | `scripts/mcp-server.ts` (6 read-only tools), `docs/MCP-AND-AGENTS.md` |
| **Phase 10** | Open Source Readiness, Audits & Release Candidate | **DONE** | `v1.0.0-rc.1` | `NOTICE`, clean-env bootstrap, `npm audit`, Semgrep, zero AGPL-3.0 |

---

## Verified Operational Feature Matrix

| Capability | UI | API | CLI | MCP | Verified |
|---|---|---|---|---|---|
| 26 Provider Quota Monitors + Multi-Account OAuth | `/` | `/api/providers/[provider]` | `status` / `quota` | — | Live + Tests |
| Encrypted Key Vault + Touch ID Passkeys | `/keys`, `/settings` | `/api/keys*`, `/api/auth/passkey*` | — | — | Live + Tests |
| Unified Metadata-Only Collector (Codex/Claude/OpenCode/Antigravity) | `/subscriptions` | `/api/subscriptions/roi` | `backfill` | `tokenscope_get_usage_summary` | Live (9,969 events / 1.95B tok) |
| Pricing Engine V2 & Model ID Resolver | `/subscriptions` | `/api/pricing` | `roi` | `tokenscope_get_roi_report` | Live + Golden Tests |
| Subscription & ROI Tracker | `/subscriptions` | `/api/subscriptions*` | `roi [--csv] [--json]` | `tokenscope_get_roi_report` | Live + Tests |
| Free AI Finder | `/free-ai` | `/api/free-models` | `free [--json]` | `tokenscope_find_free_models` | Build + Tests |
| Smart Model Router (5 Strategies) | `/router` | `/api/router` | `route [--json]` | `tokenscope_recommend_model` | Build + Tests |
| Project Analytics & Sanitized Public Export | `/projects` | `/api/analytics/projects` | `projects [--public]` | `tokenscope_get_project_analytics` | Build + Tests |
| Open Source Budget Mode & Strict Zero Cost | `/settings` (API) | `/api/budget` | `budget [--json]` | `tokenscope_get_budget_status` | Build + Tests |

---

## Deferred (Post-Local-First)
- **Supabase** optional cloud sync (never mandatory)
- **Stripe / Paywall** (not planned for local-first open-source core)
