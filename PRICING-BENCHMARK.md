# Pricing & Usage Benchmark (`PRICING-BENCHMARK.md`)

**Date:** 2026-12-01  
**Environment:** Local macOS (offline/local-only execution; zero login, upload, submit, autosubmit, or leaderboard sync).  
**Tools Compared:**
- **TokDock** (Phase 4/3 baseline before Pricing Engine V2 & Usage Recovery)
- **ccusage** (`npx ccusage@latest daily --offline --json`)
- **Tokscale CLI** (`npx tokscale@latest --offline models --json` & `--offline clients`)
- **CodexBar.app:** Checked `/Applications/CodexBar.app`, `~/Applications/CodexBar.app`, and Spotlight (`mdfind "kMDItemFSName == 'CodexBar.app'"`) — **not installed** on this Mac at benchmark time.

---

## 1. Per-Client Comparison (Local Mac Logs, All Available Dates `2026-07-15` .. `2026-12-01`)

| Client | Tool | Files / Sources | Events / Msgs | Sessions | Models | Input Tokens | Cached Input | Cache Write | Output Tokens | Reasoning Tokens | API Eq. (USD) | Unpriced | Data Coverage |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Claude Code** | TokDock | 2 `.jsonl` | 2 | 1 | 1 | 4 | 51,731 | 15,405 | 441 | 0 | $0.00 | 2 (`claude-sonnet-5`) | `full_tokens` (unpriced) |
| **Claude Code** | ccusage | `~/.claude/projects` | — | — | 1 | 4 | 51,731 | 15,405 | 441 | 0 | $0.08 | 0 | `full_tokens` |
| **Claude Code** | Tokscale | `~/.claude/projects` | 2 | — | 1 | 4 | 51,731 | 15,405 | 441 | 0 | $0.00 (offline) | — | `full_tokens` |
| **OpenCode** | TokDock | 1 `opencode.db` | 524 | 3 | 2 | 2,388,007 | 48,914,880 | 0 | 279,615 | 322,937 | $0.00 | 524 (`:free`/`-free`) | `full_tokens` (free) |
| **OpenCode** | ccusage | `opencode.db` | — | — | 2 | 2,388,007 | 48,914,880 | 0 | 279,615 | — | $0.00 | 2 models | `full_tokens` (free) |
| **OpenCode** | Tokscale | `opencode.db` | 531 | — | 2 | 2,388,007 | 48,914,880 | 0 | 279,615 | 322,937 | $0.00 | — | `full_tokens` (free) |
| **Codex CLI** | TokDock | 24 `.jsonl` | 2,273 | 23 | 4 | 10,595,121 | 461,337,600 | 0 | 1,224,508 | 350,781 | $0.00 | 2,273 | `full_tokens` (partial files) |
| **Codex CLI** | ccusage | 55 rollout files | — | — | 5 | ~16,077,154 | ~700,003,840 | 0 | ~1,223,748 | — | ~$188.89 | 0 | `full_tokens` |
| **Codex CLI** | Tokscale | 55 rollout files | 3,632 | — | 6 | 16,077,154 | 700,003,840 | 0 | 1,223,748 | 421,636 | $0.00 (offline) | — | `full_tokens` |
| **Antigravity** | TokDock (baseline) | 0 (quota % only) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | $0.00 | — | `quota_only` |
| **Antigravity** | ccusage | `~/.gemini/antigravity/conversations/*.db` | — | — | 11+ | ~158.6M+ | ~1.13B+ | 0 | ~6.39M+ | — | ~$535.33 | 5 internal models | `full_tokens` (protobuf) |
| **Antigravity** | Tokscale | `~/.gemini/antigravity/conversations/*.db` | 6,219 | — | 9 | 158,626,364 | 1,131,680,054 | 0 | 6,390,336 | 1,784,364 | $0.00 (offline) | — | `full_tokens` (protobuf) |

> **Note:** On `claude` and `opencode`, TokDock's token counts (`input`, `cached`, `cache_write`, `output`, `reasoning`) match `ccusage` and `tokscale` **to the exact token**.

---

## 2. Exact Root Cause of the 2,797 Unpriced Events (and Missing Usage)

1. **Outdated Hardcoded Pricing Catalog (`src/lib/subscriptions/pricing.ts`)**:
   - Contained only 19 early-2025/early-2026 model patterns (`gpt-5.4`, `claude-sonnet-4-5`, etc.).
   - Actual local logs contain newer 2026 models present in LiteLLM / Models.dev:
     - `gpt-6.2-sol` (1,826 events), `gpt-6.1-sol` (127 events), `gpt-6.2-astra` (71 events), `claude-sonnet-5` (2 events).
2. **Free Models Marked as `unpriced` Instead of `$0` Free**:
   - `deepseek-v4.1-flash-free` (472 events) and `nvidia/nemotron-3-ultra-550b-a55b:free` (52 events) were counted as `unpriced` (`524` events) instead of `$0.00` free (`isFree: true, unpriced: false`).
3. **Internal / Dynamic Router Models**:
   - `codex-auto-review` (249 events) is an internal Codex review router not listed in public API price sheets; it must remain `unknown` unless explicitly documented or overridden by the user.
4. **Compressed Codex Rollout Logs (`.jsonl.zst`)**:
   - `codex-logs.ts` only walked `*.jsonl` (24 files), skipping **31 zstd-compressed rollout files** (`~/.codex/sessions/2026/11/{19,20,21}/*.jsonl.zst`), which caused `~5.48M` input tokens, `~238.7M` cached input tokens, and models `gpt-5.6-luna` / `gpt-5.6-terra` to be missed.
5. **Antigravity Local Protobuf DBs Not Scanned Yet**:
   - `~/.gemini/antigravity/conversations/*.db` contains **64 SQLite databases** with protobuf-encoded `steps` / `gen_metadata` containing exact token counts and model IDs (`~1.29B` tokens, `~6,219` messages), which TokDock baseline did not yet parse.

---

## 3. Before / After Coverage (Verified Live on Mac)

- **Baseline Before Pricing Engine V2 & Backfill (Commit 4):**
  - Events: `2,799` stored (`0` priced, `2,799` unpriced -> **0.0%** event coverage).
  - Tokens: `523.7M` stored (`0` priced -> **0.0%** token coverage).
  - Estimated API Equivalent: `$0.00`.
- **After Pricing Engine V2 (before `.jsonl.zst` & Antigravity backfill):**
  - Events: `2,799` stored (`2,550` priced, `249` unpriced `codex-auto-review` -> **91.10%** event coverage).
  - Tokens: `524.8M` stored (`502.5M` priced -> **95.75%** token coverage).
- **After Safe Historical Backfill (`cli.ts backfill --full`, with Codex `.jsonl.zst` + Antigravity `.db` protobufs):**
  - Events: `9,969` stored (`8,999` priced, `970` unpriced internal/router models -> **90.27%** event coverage; 100% of publicly-priced models covered).
  - Tokens: `1,949,848,262` (~1.95B) stored (`1,811,454,187` priced -> **92.90%** token coverage).
  - Estimated API Equivalent: **`$606.55`**.
  - Unpriced models preserved transparently as `unknown` (zero fabricated prices): `codex-auto-review` (249), `gemini-flash-worker-agy`, `gemini-pro-orchestrator-neon`, `gemini-4-hydrogen-tiered-high`, `model_placeholder_m532`.
