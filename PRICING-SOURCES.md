# Pricing & Collector Reference Sources (`PRICING-SOURCES.md`)

**Date:** 2026-12-01  
**Policy:** Zero AGPL-3.0 code incorporated. Zero paid AI calls. Zero external telemetry or leaderboard uploads.

---

## 1. Pricing Datasets & APIs

| Source | Endpoint / Location | License / Terms | Usage in TokDock | Validation & Safety |
|---|---|---|---|---|
| **LiteLLM Model Pricing DB** | `https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json` | **MIT** (outside `litellm/enterprise/`) | Primary broad model catalog (7,200+ keys: input, cache read, cache write, output, context tiers) | Zod schema validation, non-negative finite rates, outlier cap, atomic `0600` snapshot fallback |
| **Models.dev API** | `https://models.dev/api.json` | **MIT** (`sst/models.dev`) | Secondary gap-filler + model capability metadata (context window, tool calling, vision, reasoning) | Zod schema validation, offline snapshot fallback, separated from quality benchmarks |
| **OpenRouter Models API** | `https://openrouter.ai/api/v1/models` | Public unauthenticated REST API | Free `:free` model discovery, OpenRouter slug pricing, context window metadata | `safeHttpsRequest`, response size cap, no API key sent |
| **Official Provider Lists** | OpenAI, Anthropic, Google/Vertex, xAI, DeepSeek | Public documentation | Bundled baseline + historical `effectiveFrom` entries | Curated, provenance-tagged `official` |
| **User Overrides** | `<TOKENSCOPE_DATA_DIR>/pricing-overrides.json` | Local user config | Explicit per-model rate overrides (`user_override`) | Strict Zod validation, Passkey step-up on API mutation |

---

## 2. Reference Repositories Audited

| Repository | License | Reuse Decision | Key Lessons Applied |
|---|---|---|---|
| `ccusage/ccusage` | **MIT** | Concepts & algorithm patterns adapted | Cost modes (`auto`, `calculate`, `display`), non-aggressive Model ID normalization, 5m/1h cache write split, Antigravity `.db` protobuf schema |
| `steipete/CodexBar` | **MIT** | Concepts & macOS provider patterns | Multi-account OAuth, menu bar/daemon patterns |
| `junhoyeo/tokscale` | **MIT** (CLI) / **AGPL-3.0** (Web App) | **CLI concepts only; ZERO web-app code** | Client scan paths, `.jsonl.zst` Codex support, Antigravity extension `.db` coverage |
| `inspireui/openusage-app` | **MIT** | Concepts & pricing layering | Layered snapshot architecture (supplement -> LiteLLM -> models.dev), explicit unpriced warnings |
| `stofancy/harnesscope` | **MIT** | Concepts | Codex `tier_pricing.json` & `model_aliases.json` patterns |
| `thiga-co/tokstat` | **MIT** | Concepts | Pure-Python protobuf wire-format decoder for Antigravity `.db` (`steps`, `gen_metadata`) |
| `BerriAI/litellm` | **MIT** (root JSON) | Dataset | `model_prices_and_context_window.json` schema |
| `sst/models.dev` | **MIT** | Dataset & capability schema | `api.json` model capabilities & pricing |
| `missuo/tokens` | **MIT** | Concepts | Token aggregation patterns |
| `ericnunes30/agent-usage-dashboard` | **No LICENSE file** | **Do NOT copy code** | Inspected UI concepts only |
