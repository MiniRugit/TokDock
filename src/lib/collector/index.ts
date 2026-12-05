import {
  ensureSharedSqliteDb,
  runSqlite,
  sqlNullableNumber,
  sqlString,
} from "@/lib/db/sqlite";
import type { ProviderId, ProviderSnapshot } from "@/lib/providers/types";
import { collectAntigravityLogs } from "./antigravity-logs";
import { collectClaudeLogs } from "./claude-logs";
import { collectCodexLogs } from "./codex-logs";
import { collectOpenCodeLogs } from "./opencode-logs";
import type {
  CollectorCheckpoint,
  CollectorClientDoc,
  CollectorRunResult,
  TokenUsageEvent,
} from "./types";
import { extractVertexTokenEvents } from "./vertex-logs";

export type {
  CollectorCheckpoint,
  CollectorClientDoc,
  CollectorRunResult,
  TokenUsageEvent,
} from "./types";

export const COLLECTOR_CLIENT_DOCS: CollectorClientDoc[] = [
  {
    client: "Codex CLI / Desktop",
    provider: "codex",
    logPath: "~/.codex/sessions/**/*.jsonl",
    format: "JSONL (session_meta, turn_context, event_msg token_count)",
    availableTokens: [
      "input_tokens (includes cached_input_tokens)",
      "cached_input_tokens",
      "output_tokens (includes reasoning_output_tokens)",
      "reasoning_output_tokens",
    ],
    modelIdentification: "turn_context.payload.model",
    sessionIdentification: "session_meta.payload.id",
    projectIdentification: "session_meta.payload.cwd / turn_context.payload.cwd",
    accountIdentification: "Local ~/.codex/auth.json account_id (not per-line)",
    limitations: "Cumulative total_token_usage fallback when last_token_usage is omitted.",
  },
  {
    client: "Claude Code",
    provider: "claude",
    logPath: "~/.claude/projects/**/*.jsonl",
    format: "JSONL (message.usage, sessionId, cwd, model)",
    availableTokens: [
      "input_tokens (uncached)",
      "cache_read_input_tokens",
      "cache_creation_input_tokens",
      "output_tokens",
    ],
    modelIdentification: "message.model",
    sessionIdentification: "sessionId / filename",
    projectIdentification: "cwd or parent project directory name",
    accountIdentification: "Single local Keychain credential",
    limitations: "Reasoning tokens not reported separately from output_tokens.",
  },
  {
    client: "OpenCode",
    provider: "opencode",
    logPath: "~/.local/share/opencode/opencode.db",
    format: "SQLite (part, message, session tables; step-finish rows)",
    availableTokens: [
      "tokens.input",
      "tokens.output",
      "tokens.reasoning",
      "tokens.cache.read",
      "tokens.cache.write",
      "cost",
    ],
    modelIdentification: "message.data -> $.modelID",
    sessionIdentification: "part.session_id",
    projectIdentification: "session.directory",
    accountIdentification: "Local OpenCode Zen / Go",
    limitations: "Only tracks local OpenCode runs on this machine.",
  },
  {
    client: "Vertex AI (GCP)",
    provider: "vertexai",
    logPath: "monitoring.googleapis.com (30d online_serving metrics)",
    format: "Cloud Monitoring v3 TimeSeries API",
    availableTokens: ["input token_count", "output token_count", "model_invocation_count"],
    modelIdentification: "resource.labels.model_user_id",
    sessionIdentification: "Monthly project aggregate",
    projectIdentification: "GCP projectId",
    accountIdentification: "GCP project / gcloud account",
    limitations: "Cached/reasoning tokens are not split in online_serving/token_count.",
  },
  {
    client: "Antigravity",
    provider: "antigravity",
    logPath: "daily-cloudcode-pa.googleapis.com + local language_server",
    format: "Quota % summary by model group (Gemini, Claude & GPT, Argon)",
    availableTokens: ["Quota remainingFraction % only (no local token ledger)"],
    modelIdentification: "Model group displayName",
    sessionIdentification: "Per OAuth account",
    projectIdentification: "cloudaicompanionProject",
    accountIdentification: "Verified Google OAuth email",
    limitations: "Does NOT expose raw token counts; cannot be converted to exact USD.",
  },
  {
    client: "Cursor & Grok Bot",
    provider: "cursor",
    logPath: "api2.cursor.sh + cursor.com/api/usage-summary",
    format: "Quota % + on-demand spend cents",
    availableTokens: ["Plan %, on-demand USD cents (no local token ledger)"],
    modelIdentification: "Auto / API / Grok Bot buckets",
    sessionIdentification: "Per account",
    projectIdentification: "N/A",
    accountIdentification: "Email / JWT sub",
    limitations: "Token counts are not exposed; only % and on-demand USD are reliable.",
  },
  {
    client: "GitHub Copilot",
    provider: "copilot",
    logPath: "api.github.com/copilot_internal/user",
    format: "Quota % (chat, completions, premium_interactions)",
    availableTokens: ["Quota % / interaction counts only"],
    modelIdentification: "Quota bucket ID",
    sessionIdentification: "Per GitHub user",
    projectIdentification: "N/A",
    accountIdentification: "GitHub login",
    limitations: "No raw token counts exposed.",
  },
  {
    client: "Windsurf",
    provider: "windsurf",
    logPath: "~/Library/Application Support/Windsurf/User/globalStorage/state.vscdb",
    format: "SQLite state.vscdb",
    availableTokens: ["Local auth/plan metadata"],
    modelIdentification: "N/A",
    sessionIdentification: "N/A",
    projectIdentification: "N/A",
    accountIdentification: "Local email/session",
    limitations: "No local token usage log.",
  },
  {
    client: "Gemini CLI",
    provider: "gemini",
    logPath: "~/.gemini/oauth_creds.json + cloudcode-pa",
    format: "Quota % per Gemini model",
    availableTokens: ["Quota remainingFraction % only"],
    modelIdentification: "modelId in retrieveUserQuota",
    sessionIdentification: "Per OAuth account",
    projectIdentification: "N/A",
    accountIdentification: "Google account",
    limitations: "No raw token counts exposed.",
  },
];

async function loadCheckpoints(
  dbPath: string,
): Promise<Map<string, CollectorCheckpoint>> {
  const out = await runSqlite(
    dbPath,
    "SELECT source_path, inode, byte_offset, last_mtime_ms FROM collector_checkpoints;",
    true,
  );
  const rows = (out.trim() ? JSON.parse(out) : []) as Array<{
    source_path: string;
    inode: number;
    byte_offset: number;
    last_mtime_ms: number;
  }>;
  const map = new Map<string, CollectorCheckpoint>();
  for (const r of rows) {
    map.set(r.source_path, {
      sourcePath: r.source_path,
      inode: Number(r.inode),
      byteOffset: Number(r.byte_offset),
      lastMtimeMs: Number(r.last_mtime_ms),
    });
  }
  return map;
}

async function persistCollectorBatch(
  dbPath: string,
  events: TokenUsageEvent[],
  checkpoints: CollectorCheckpoint[],
): Promise<number> {
  if (events.length === 0 && checkpoints.length === 0) return 0;
  const nowIso = new Date().toISOString();
  const statements: string[] = ["BEGIN;"];

  for (const ev of events) {
    statements.push(
      `INSERT INTO token_usage_events (event_key, timestamp, date, provider, account_id, project_key, session_id, model, input_tokens, output_tokens, cached_input_tokens, cache_write_tokens, reasoning_tokens, reasoning_included_in_output, reported_cost_usd, source)
       VALUES (${sqlString(ev.eventKey)}, ${sqlString(ev.timestamp)}, ${sqlString(ev.date)}, ${sqlString(ev.provider)}, ${sqlString(ev.accountId)}, ${sqlString(ev.projectKey)}, ${sqlString(ev.sessionId)}, ${sqlString(ev.model)}, ${ev.inputTokens}, ${ev.outputTokens}, ${ev.cachedInputTokens}, ${ev.cacheWriteTokens}, ${ev.reasoningTokens}, ${ev.reasoningIncludedInOutput ? 1 : 0}, ${sqlNullableNumber(ev.reportedCostUsd)}, ${sqlString(ev.source)})
       ON CONFLICT(event_key) DO UPDATE SET
         input_tokens = excluded.input_tokens,
         output_tokens = excluded.output_tokens,
         cached_input_tokens = excluded.cached_input_tokens,
         cache_write_tokens = excluded.cache_write_tokens,
         reasoning_tokens = excluded.reasoning_tokens,
         reported_cost_usd = excluded.reported_cost_usd;`,
    );
  }

  for (const cp of checkpoints) {
    statements.push(
      `INSERT INTO collector_checkpoints (source_path, inode, byte_offset, last_mtime_ms, updated_at)
       VALUES (${sqlString(cp.sourcePath)}, ${cp.inode}, ${cp.byteOffset}, ${cp.lastMtimeMs}, ${sqlString(nowIso)})
       ON CONFLICT(source_path) DO UPDATE SET
         inode = excluded.inode,
         byte_offset = excluded.byte_offset,
         last_mtime_ms = excluded.last_mtime_ms,
         updated_at = excluded.updated_at;`,
    );
  }

  statements.push("COMMIT;");
  await runSqlite(dbPath, statements.join("\n"));
  return events.length;
}

export async function runUnifiedCollector(options: {
  vertexSnapshots?: ProviderSnapshot[];
  codexDir?: string;
  claudeDir?: string;
  opencodeDbPath?: string;
  antigravityDir?: string;
} = {}): Promise<CollectorRunResult> {
  const dbPath = await ensureSharedSqliteDb();
  const checkpoints = await loadCheckpoints(dbPath);

  const [codex, claude, opencode, antigravity] = await Promise.all([
    collectCodexLogs(checkpoints, options.codexDir),
    collectClaudeLogs(checkpoints, options.claudeDir),
    collectOpenCodeLogs(checkpoints, options.opencodeDbPath),
    collectAntigravityLogs(checkpoints, options.antigravityDir),
  ]);

  const vertexEvents = options.vertexSnapshots
    ? extractVertexTokenEvents(options.vertexSnapshots)
    : [];

  const allEvents = [
    ...codex.events,
    ...claude.events,
    ...opencode.events,
    ...antigravity.events,
    ...vertexEvents,
  ];
  const allCheckpoints = [
    ...codex.nextCheckpoints,
    ...claude.nextCheckpoints,
    ...opencode.nextCheckpoints,
    ...antigravity.nextCheckpoints,
  ];

  await persistCollectorBatch(dbPath, allEvents, allCheckpoints);

  return {
    eventsImported: allEvents.length,
    filesScanned:
      codex.filesScanned +
      claude.filesScanned +
      opencode.filesScanned +
      antigravity.filesScanned,
    sources: {
      codex: { events: codex.events.length, files: codex.filesScanned },
      claude: { events: claude.events.length, files: claude.filesScanned },
      opencode: { events: opencode.events.length, files: opencode.filesScanned },
      antigravity: {
        events: antigravity.events.length,
        files: antigravity.filesScanned,
      },
      vertexai: { events: vertexEvents.length, files: vertexEvents.length > 0 ? 1 : 0 },
    },
  };
}

export async function queryTokenUsage(options: {
  days?: number;
  sinceIso?: string;
  provider?: ProviderId;
  projectKey?: string;
  nowMs?: number;
} = {}): Promise<TokenUsageEvent[]> {
  const dbPath = await ensureSharedSqliteDb();
  const nowMs = options.nowMs ?? Date.now();
  const days = options.days ?? 30;
  const where: string[] = [];

  if (options.sinceIso) {
    where.push(`timestamp >= ${sqlString(options.sinceIso)}`);
  } else if (days > 0 && days < 3650) {
    const cutoffDate = new Date(nowMs - days * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    where.push(`date >= ${sqlString(cutoffDate)}`);
  }
  if (options.provider) {
    where.push(`provider = ${sqlString(options.provider)}`);
  }
  if (options.projectKey) {
    where.push(`project_key = ${sqlString(options.projectKey)}`);
  }

  const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const out = await runSqlite(
    dbPath,
    `SELECT event_key, timestamp, date, provider, account_id, project_key, session_id, model,
            input_tokens, output_tokens, cached_input_tokens, cache_write_tokens,
            reasoning_tokens, reasoning_included_in_output, reported_cost_usd, source
     FROM token_usage_events ${clause}
     ORDER BY timestamp ASC;`,
    true,
  );

  const rows = (out.trim() ? JSON.parse(out) : []) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    eventKey: String(r.event_key),
    timestamp: String(r.timestamp),
    date: String(r.date),
    provider: r.provider as ProviderId,
    accountId: String(r.account_id),
    projectKey: String(r.project_key),
    sessionId: String(r.session_id),
    model: String(r.model),
    inputTokens: Number(r.input_tokens ?? 0),
    outputTokens: Number(r.output_tokens ?? 0),
    cachedInputTokens: Number(r.cached_input_tokens ?? 0),
    cacheWriteTokens: Number(r.cache_write_tokens ?? 0),
    reasoningTokens: Number(r.reasoning_tokens ?? 0),
    reasoningIncludedInOutput: Number(r.reasoning_included_in_output ?? 1) === 1,
    reportedCostUsd:
      r.reported_cost_usd !== null && r.reported_cost_usd !== undefined
        ? Number(r.reported_cost_usd)
        : undefined,
    source: String(r.source),
  }));
}

interface CollectorRunState {
  lastRunAt: number;
  inFlight?: Promise<void>;
}

const collectorGlobal = globalThis as typeof globalThis & {
  tokenScopeCollectorState?: CollectorRunState;
};

export async function ensureTokenUsageCollected(ttlMs = 60_000): Promise<void> {
  const state = (collectorGlobal.tokenScopeCollectorState ??= { lastRunAt: 0 });
  if (Date.now() - state.lastRunAt < ttlMs) return;
  if (state.inFlight) {
    await state.inFlight;
    return;
  }
  state.inFlight = runUnifiedCollector()
    .then(() => {
      state.lastRunAt = Date.now();
    })
    .catch(() => undefined)
    .finally(() => {
      state.inFlight = undefined;
    });
  await state.inFlight;
}
