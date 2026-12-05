import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { assertRegularFileNoFollow } from "@/lib/security/fs";
import {
  analyzeZenFreeUsage,
  isFreeZenModel,
  type FreeUsageReport,
  type OpenCodeDbReadOptions,
  type OpenCodeDbSnapshot,
  type UsageObservation,
} from "./zen-fut";

const execFileAsync = promisify(execFile);

export const OPENCODE_DB_PATH =
  process.env.OPENCODE_DB_PATH ??
  join(homedir(), ".local", "share", "opencode", "opencode.db");

interface StepFinishRow {
  at_ms: number;
  provider_id: string | null;
  model_id: string | null;
  input: number | null;
  output: number | null;
  reasoning: number | null;
  cache_read: number | null;
  cache_write: number | null;
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function parseRows(stdout: string): StepFinishRow[] {
  const text = stdout.trim();
  if (!text) return [];
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (row): row is StepFinishRow =>
      typeof row === "object" &&
      row !== null &&
      typeof (row as StepFinishRow).at_ms === "number",
  );
}

export async function readOpenCodeFreeUsage(
  options: OpenCodeDbReadOptions = {},
): Promise<OpenCodeDbSnapshot> {
  const dbPath = options.dbPath ?? OPENCODE_DB_PATH;
  await assertRegularFileNoFollow(dbPath);

  const now = options.now ? new Date(options.now) : new Date();
  const startMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const sql = `
    SELECT
      p.time_created AS at_ms,
      json_extract(m.data, '$.providerID') AS provider_id,
      json_extract(m.data, '$.modelID') AS model_id,
      json_extract(p.data, '$.tokens.input') AS input,
      json_extract(p.data, '$.tokens.output') AS output,
      json_extract(p.data, '$.tokens.reasoning') AS reasoning,
      json_extract(p.data, '$.tokens.cache.read') AS cache_read,
      json_extract(p.data, '$.tokens.cache.write') AS cache_write
    FROM part p
    JOIN message m ON m.id = p.message_id
    WHERE json_extract(p.data, '$.type') = 'step-finish'
      AND p.time_created >= ${startMs}
    ORDER BY p.time_created ASC
  `;

  const { stdout } = await execFileAsync(
    "sqlite3",
    ["-readonly", "-json", dbPath, sql],
    { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 },
  );
  const rows = parseRows(stdout);
  const providerIDs = options.providerIDs
    ? new Set(options.providerIDs)
    : new Set(["opencode"]);
  const freeModelIds = options.freeModelIds ?? [];

  const observations: UsageObservation[] = [];
  for (const row of rows) {
    const providerID = row.provider_id ?? undefined;
    if (providerID && !providerIDs.has(providerID)) continue;
    const model = row.model_id ?? "unknown";
    if (!isFreeZenModel(model, freeModelIds)) continue;
    observations.push({
      at: row.at_ms,
      model,
      providerID,
      outcome: "completed",
      counted: true,
      source: "opencode-db",
      tokens: {
        input: numberOrZero(row.input),
        output: numberOrZero(row.output),
        reasoning: numberOrZero(row.reasoning),
        cacheRead: numberOrZero(row.cache_read),
        cacheWrite: numberOrZero(row.cache_write),
      },
    });
  }

  const report: FreeUsageReport = analyzeZenFreeUsage(observations, {
    ...options,
    now,
    coverage: options.coverage ?? "local-only",
  });

  return {
    dbPath,
    observations,
    report,
    diagnostics: {
      stepFinishRows: rows.length,
      providerErrorRows: 0,
      freeLimitRows: 0,
      ignoredRows: rows.length - observations.length,
      lowerBound: true,
      note: "Counts are derived from local OpenCode step-finish rows. Other devices and users behind the same public IP are not visible.",
    },
  };
}
