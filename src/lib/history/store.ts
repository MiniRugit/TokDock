import { execFile } from "node:child_process";
import { rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type {
  ProviderId,
  ProviderSnapshot,
  UsageQuality,
  UsageWindowUnit,
} from "@/lib/providers/types";
import {
  assertRegularFileNoFollow,
  ensurePrivateDir,
  ensurePrivateFile,
  readSmallFileNoFollow,
  resolveDataDir,
} from "@/lib/security/fs";

const execFileAsync = promisify(execFile);

export interface UsageHistoryPoint {
  timestamp: string;
  provider: ProviderId;
  accountId: string;
  accountLabel: string;
  windowId: string;
  windowLabel: string;
  usedPercent?: number;
  used?: number;
  limit?: number;
  remaining?: number;
  unit?: UsageWindowUnit;
  quality?: UsageQuality;
}

const DEFAULT_RETENTION_DAYS = 30;
const DEDUP_BUCKET_MS = 5 * 60 * 1000;
const MAX_POINTS = 10_000;

let queue: Promise<unknown> = Promise.resolve();

function withLock<T>(operation: () => Promise<T>): Promise<T> {
  const run = queue.then(operation, operation);
  queue = run.catch(() => undefined);
  return run;
}

export function historyStorePath(): string {
  return join(resolveDataDir(), "history.sqlite");
}

function legacyJsonPath(): string {
  return join(resolveDataDir(), "history.json");
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function sqlNullableString(value: string | undefined): string {
  return value === undefined ? "NULL" : sqlString(value);
}

function sqlNullableNumber(value: number | undefined): string {
  return value !== undefined && Number.isFinite(value) ? String(value) : "NULL";
}

async function runSqlite(dbPath: string, sql: string, jsonOutput = false): Promise<string> {
  const args = jsonOutput ? ["-json", dbPath, sql] : [dbPath, sql];
  const { stdout } = await execFileAsync("sqlite3", args, {
    timeout: 8_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

async function readConfiguredRetentionDays(): Promise<number> {
  try {
    const raw = await readSmallFileNoFollow(
      join(resolveDataDir(), "settings.json"),
      64 * 1024,
    );
    const parsed = JSON.parse(raw) as { historyRetentionDays?: unknown };
    if (
      typeof parsed.historyRetentionDays === "number" &&
      Number.isFinite(parsed.historyRetentionDays)
    ) {
      return Math.min(365, Math.max(1, Math.round(parsed.historyRetentionDays)));
    }
  } catch {
    // Optional settings.json
  }
  return DEFAULT_RETENTION_DAYS;
}

async function ensureDbInitialized(): Promise<string> {
  const dbPath = historyStorePath();
  await ensurePrivateDir(dirname(dbPath));

  try {
    await assertRegularFileNoFollow(dbPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  await runSqlite(
    dbPath,
    `PRAGMA journal_mode=DELETE;
    CREATE TABLE IF NOT EXISTS usage_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      bucket INTEGER NOT NULL,
      provider TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_label TEXT NOT NULL,
      window_id TEXT NOT NULL,
      window_label TEXT NOT NULL,
      used_percent REAL,
      used REAL,
      limit_val REAL,
      remaining REAL,
      unit TEXT,
      quality TEXT,
      UNIQUE(provider, account_id, window_id, bucket)
    );
    CREATE INDEX IF NOT EXISTS idx_usage_history_ts ON usage_history(timestamp);`,
  );
  await ensurePrivateFile(dbPath);
  await ensurePrivateFile(`${dbPath}-wal`).catch(() => {});
  await ensurePrivateFile(`${dbPath}-shm`).catch(() => {});

  // One-time migration from legacy history.json if present
  const legacyPath = legacyJsonPath();
  try {
    const raw = await readSmallFileNoFollow(legacyPath, 5 * 1024 * 1024);
    const parsed = JSON.parse(raw) as {
      version?: number;
      points?: UsageHistoryPoint[];
    };
    if (parsed.version === 1 && Array.isArray(parsed.points) && parsed.points.length > 0) {
      const statements: string[] = ["BEGIN;"];
      for (const p of parsed.points) {
        const tsMs = Date.parse(p.timestamp);
        if (!Number.isFinite(tsMs) || !p.provider || !p.accountId || !p.windowId) continue;
        const bucket = Math.floor(tsMs / DEDUP_BUCKET_MS);
        statements.push(
          `INSERT INTO usage_history (timestamp, bucket, provider, account_id, account_label, window_id, window_label, used_percent, used, limit_val, remaining, unit, quality)
           VALUES (${sqlString(p.timestamp)}, ${bucket}, ${sqlString(p.provider)}, ${sqlString(p.accountId)}, ${sqlString(p.accountLabel || p.accountId)}, ${sqlString(p.windowId)}, ${sqlString(p.windowLabel || p.windowId)}, ${sqlNullableNumber(p.usedPercent)}, ${sqlNullableNumber(p.used)}, ${sqlNullableNumber(p.limit)}, ${sqlNullableNumber(p.remaining)}, ${sqlNullableString(p.unit)}, ${sqlNullableString(p.quality)})
           ON CONFLICT(provider, account_id, window_id, bucket) DO NOTHING;`,
        );
      }
      statements.push("COMMIT;");
      await runSqlite(dbPath, statements.join("\n"));
    }
    await rename(legacyPath, `${legacyPath}.migrated`).catch(() => {});
  } catch {
    // No legacy history.json to migrate
  }

  return dbPath;
}

export async function recordSnapshots(
  snapshots: ProviderSnapshot[],
  nowMs = Date.now(),
  retentionDaysOverride?: number,
): Promise<number> {
  const incoming: UsageHistoryPoint[] = [];

  for (const snapshot of snapshots) {
    if (snapshot.status !== "ok") continue;
    for (const window of snapshot.windows) {
      if (
        window.usedPercent === undefined &&
        window.used === undefined &&
        window.remaining === undefined
      ) {
        continue;
      }
      incoming.push({
        timestamp: new Date(nowMs).toISOString(),
        provider: snapshot.provider,
        accountId: snapshot.account.id,
        accountLabel: snapshot.account.label,
        windowId: window.id,
        windowLabel: window.label,
        usedPercent: window.usedPercent,
        used: window.used,
        limit: window.limit,
        remaining: window.remaining,
        unit: window.unit,
        quality: window.quality,
      });
    }
  }

  if (incoming.length === 0) {
    return 0;
  }

  return withLock(async () => {
    const dbPath = await ensureDbInitialized();
    const retentionDays =
      retentionDaysOverride ?? (await readConfiguredRetentionDays());
    const cutoffIso = new Date(
      nowMs - Math.max(1, retentionDays) * 24 * 60 * 60 * 1000,
    ).toISOString();
    const currentBucket = Math.floor(nowMs / DEDUP_BUCKET_MS);

    const statements: string[] = [
      "BEGIN;",
      `DELETE FROM usage_history WHERE timestamp < ${sqlString(cutoffIso)};`,
    ];

    for (const p of incoming) {
      statements.push(
        `INSERT INTO usage_history (timestamp, bucket, provider, account_id, account_label, window_id, window_label, used_percent, used, limit_val, remaining, unit, quality)
         VALUES (${sqlString(p.timestamp)}, ${currentBucket}, ${sqlString(p.provider)}, ${sqlString(p.accountId)}, ${sqlString(p.accountLabel)}, ${sqlString(p.windowId)}, ${sqlString(p.windowLabel)}, ${sqlNullableNumber(p.usedPercent)}, ${sqlNullableNumber(p.used)}, ${sqlNullableNumber(p.limit)}, ${sqlNullableNumber(p.remaining)}, ${sqlNullableString(p.unit)}, ${sqlNullableString(p.quality)})
         ON CONFLICT(provider, account_id, window_id, bucket) DO UPDATE SET
           timestamp = excluded.timestamp,
           account_label = excluded.account_label,
           window_label = excluded.window_label,
           used_percent = excluded.used_percent,
           used = excluded.used,
           limit_val = excluded.limit_val,
           remaining = excluded.remaining,
           unit = excluded.unit,
           quality = excluded.quality;`,
      );
    }

    statements.push(
      `DELETE FROM usage_history WHERE id NOT IN (SELECT id FROM usage_history ORDER BY timestamp DESC LIMIT ${MAX_POINTS});`,
      "COMMIT;",
    );

    await runSqlite(dbPath, statements.join("\n"));
    return incoming.length;
  });
}

interface SqliteHistoryRow {
  timestamp: string;
  provider: ProviderId;
  account_id: string;
  account_label: string;
  window_id: string;
  window_label: string;
  used_percent: number | null;
  used: number | null;
  limit_val: number | null;
  remaining: number | null;
  unit: UsageWindowUnit | null;
  quality: UsageQuality | null;
}

export async function queryHistory(
  options: {
    provider?: ProviderId;
    days?: number;
    nowMs?: number;
  } = {},
): Promise<UsageHistoryPoint[]> {
  const nowMs = options.nowMs ?? Date.now();
  const days = Math.min(365, Math.max(1, options.days ?? 7));
  const cutoffIso = new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

  return withLock(async () => {
    const dbPath = await ensureDbInitialized();
    const where = [`timestamp >= ${sqlString(cutoffIso)}`];
    if (options.provider) {
      where.push(`provider = ${sqlString(options.provider)}`);
    }

    const out = await runSqlite(
      dbPath,
      `SELECT timestamp, provider, account_id, account_label, window_id, window_label, used_percent, used, limit_val, remaining, unit, quality
       FROM usage_history
       WHERE ${where.join(" AND ")}
       ORDER BY timestamp ASC;`,
      true,
    );

    const rows = (out.trim() ? JSON.parse(out) : []) as SqliteHistoryRow[];
    return rows.map((row) => ({
      timestamp: row.timestamp,
      provider: row.provider,
      accountId: row.account_id,
      accountLabel: row.account_label,
      windowId: row.window_id,
      windowLabel: row.window_label,
      usedPercent: row.used_percent ?? undefined,
      used: row.used ?? undefined,
      limit: row.limit_val ?? undefined,
      remaining: row.remaining ?? undefined,
      unit: row.unit ?? undefined,
      quality: row.quality ?? undefined,
    }));
  });
}

export async function pruneHistory(
  retentionDays: number,
  nowMs = Date.now(),
): Promise<void> {
  const safeDays = Math.min(365, Math.max(1, Math.round(retentionDays)));
  const cutoffIso = new Date(
    nowMs - safeDays * 24 * 60 * 60 * 1000,
  ).toISOString();
  await withLock(async () => {
    const dbPath = await ensureDbInitialized();
    await runSqlite(
      dbPath,
      `DELETE FROM usage_history WHERE timestamp < ${sqlString(cutoffIso)};`,
    );
  });
}
