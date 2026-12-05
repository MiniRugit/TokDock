# Unified AI Usage Collector (`src/lib/collector/`)

TokDock's Unified AI Usage Collector aggregates **metadata-only** token and model usage from local AI clients and verified provider telemetry into the shared SQLite store (`history.sqlite`).

## Privacy & Cost Guarantees

- **Zero prompt or conversation content stored**: Only timestamps, provider IDs, model names, session IDs, project directory keys (`cwd` or GCP project IDs), and numeric token counts (`input_tokens`, `cached_input_tokens`, `cache_write_tokens`, `output_tokens`, `reasoning_tokens`) are extracted and persisted.
- **Zero paid AI calls**: All collection reads local log files/databases or existing free quota/monitoring endpoints.
- **Zero fabricated conversions**: Providers that only expose quota percentages (e.g., Antigravity, Cursor, GitHub Copilot, Gemini CLI) are never converted arbitrarily into token counts or USD equivalents. They are classified as `quota_only` in the ROI engine.
- **Incremental & Deduplicated**: Checkpoints (`collector_checkpoints` table keyed by `source_path` with `inode`, `byte_offset`, `last_mtime_ms`) allow resuming without re-scanning unchanged files and automatically resetting when log rotation/truncation occurs. Events are deduplicated via a deterministic `id` primary key (`INSERT OR IGNORE`).

## Supported AI Clients & Data Sources

| Client | Provider | Source Path / Endpoint | Format | Available Token Fields | Model / Session / Project / Account ID | Known Limitations |
|---|---|---|---|---|---|---|
| **Codex CLI / Desktop** | `codex` | `~/.codex/sessions/**/*.jsonl` | JSONL (`session_meta`, `turn_context`, `event_msg token_count`) | `input_tokens` (uncached = `raw - cached`), `cached_input_tokens`, `output_tokens`, `reasoning_tokens` (`reasoningIncludedInOutput = true`) | Model: `turn_context.payload.model`; Session: `session_meta.payload.id`; Project: `cwd` basename; Account: `~/.codex/auth.json` `account_id` | Falls back to cumulative `total_token_usage` delta when `last_token_usage` is omitted. |
| **Claude Code** | `claude` | `~/.claude/projects/**/*.jsonl` | JSONL (`message.usage`, `sessionId`, `cwd`, `model`) | `input_tokens` (uncached), `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens` | Model: `message.model`; Session: `sessionId` / filename; Project: `cwd` or project dir; Account: local Keychain credential | Reasoning tokens are not split separately from `output_tokens`. |
| **OpenCode** | `opencode` | `~/.local/share/opencode/opencode.db` | SQLite (`part`, `message`, `session` tables; `step-finish` rows) | `tokens.input`, `tokens.output`, `tokens.reasoning`, `tokens.cache.read`, `tokens.cache.write`, `cost` | Model: `message.data -> $.modelID`; Session: `part.session_id`; Project: `session.directory`; Account: local OpenCode Zen / Go | Only tracks local OpenCode runs on this machine. |
| **Vertex AI (GCP)** | `vertexai` | `monitoring.googleapis.com` (30d `online_serving` metrics) | Cloud Monitoring v3 TimeSeries API | `input token_count`, `output token_count`, `model_invocation_count` | Model: `resource.labels.model_user_id`; Session: monthly aggregate; Project: GCP `projectId`; Account: GCP project / `gcloud` account | Cached/reasoning tokens are not split in `online_serving/token_count`. |
| **Antigravity** | `antigravity` | `daily-cloudcode-pa.googleapis.com` + local `language_server` | Quota % summary by model group | Quota `remainingFraction` % only | Model: group `displayName`; Session: per OAuth account; Project: `cloudaicompanionProject`; Account: Google OAuth email | No local token ledger; cannot be converted to exact USD. |
| **Cursor & Grok Bot** | `cursor` | `api2.cursor.sh` + `cursor.com/api/usage-summary` | Quota % + on-demand spend cents | Plan %, on-demand USD cents | Model: Auto / API / Grok Bot buckets; Account: email / JWT `sub` | Raw token counts are not exposed. |
| **GitHub Copilot** | `copilot` | `api.github.com/copilot_internal/user` | Quota % (`chat`, `completions`, `premium_interactions`) | Quota % / interaction counts only | Model: quota bucket ID; Account: GitHub login | Raw token counts are not exposed. |
| **Windsurf** | `windsurf` | `~/Library/Application Support/Windsurf/User/globalStorage/state.vscdb` | SQLite `state.vscdb` | Local auth/plan metadata | Account: local email/session | No local token usage log. |
| **Gemini CLI** | `gemini` | `~/.gemini/oauth_creds.json` + `cloudcode-pa` | Quota % per Gemini model | Quota `remainingFraction` % only | Model: `modelId`; Account: Google account | Raw token counts are not exposed. |

## Double-Counting Prevention

1. **Codex `input_tokens` vs `cached_input_tokens`**: In Codex `token_count` events, `input_tokens` already includes `cached_input_tokens`. The collector stores `inputTokens = Math.max(0, rawInput - cachedInput)` and `cachedInputTokens = cachedInput`.
2. **Codex `output_tokens` vs `reasoning_output_tokens`**: In Codex `token_count` events, `output_tokens` already includes `reasoning_output_tokens`. The collector stores `reasoningTokens = reasoning` and sets `reasoningIncludedInOutput = true` so the pricing engine never bills reasoning tokens twice.
3. **Cumulative vs Delta**: When `last_token_usage` is present, it is used directly; otherwise, deltas are computed from `total_token_usage` across consecutive events in the same file.
