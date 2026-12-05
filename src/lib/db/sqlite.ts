import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import {
  assertRegularFileNoFollow,
  ensurePrivateDir,
  ensurePrivateFile,
  resolveDataDir,
} from "@/lib/security/fs";

export function historyDbPath(): string {
  return join(resolveDataDir(), "history.sqlite");
}

export function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function sqlNullableString(value: string | undefined): string {
  return value === undefined ? "NULL" : sqlString(value);
}

export function sqlNullableNumber(value: number | undefined): string {
  return value !== undefined && Number.isFinite(value) ? String(value) : "NULL";
}

export async function runSqlite(
  dbPath: string,
  sql: string,
  jsonOutput = false,
): Promise<string> {
  const args = jsonOutput
    ? ["-cmd", ".timeout 5000", "-json", dbPath]
    : ["-cmd", ".timeout 5000", dbPath];
  return new Promise((resolve, reject) => {
    const child = spawn("sqlite3", args, {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalStdout = 0;
    const maxBytes = 16 * 1024 * 1024;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("sqlite3 command timed out"));
    }, 15_000);

    child.stdout.on("data", (chunk: Buffer) => {
      totalStdout += chunk.length;
      if (totalStdout > maxBytes) {
        clearTimeout(timer);
        child.kill("SIGKILL");
        reject(new Error("sqlite3 stdout exceeded 16 MiB"));
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const errMsg = Buffer.concat(stderrChunks).toString("utf8").trim();
        reject(new Error(errMsg || `sqlite3 exited with code ${code}`));
        return;
      }
      resolve(Buffer.concat(stdoutChunks).toString("utf8"));
    });
    child.stdin.end(sql.endsWith("\n") ? sql : `${sql}\n`);
  });
}

const pendingEnsures = new Map<string, Promise<string>>();

export async function ensureSharedSqliteDb(): Promise<string> {
  const dbPath = historyDbPath();
  const inflight = pendingEnsures.get(dbPath);
  if (inflight) return inflight;

  const task = ensureSharedSqliteDbInternal(dbPath).finally(() => {
    pendingEnsures.delete(dbPath);
  });
  pendingEnsures.set(dbPath, task);
  return task;
}

async function ensureSharedSqliteDbInternal(dbPath: string): Promise<string> {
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
    CREATE INDEX IF NOT EXISTS idx_usage_history_ts ON usage_history(timestamp);

    CREATE TABLE IF NOT EXISTS token_usage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_key TEXT NOT NULL UNIQUE,
      timestamp TEXT NOT NULL,
      date TEXT NOT NULL,
      provider TEXT NOT NULL,
      account_id TEXT NOT NULL,
      project_key TEXT NOT NULL,
      session_id TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cached_input_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_included_in_output INTEGER NOT NULL DEFAULT 1,
      reported_cost_usd REAL,
      source TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_token_usage_date ON token_usage_events(date);
    CREATE INDEX IF NOT EXISTS idx_token_usage_provider ON token_usage_events(provider, date);

    CREATE TABLE IF NOT EXISTS collector_checkpoints (
      source_path TEXT PRIMARY KEY,
      inode INTEGER NOT NULL DEFAULT 0,
      byte_offset INTEGER NOT NULL DEFAULT 0,
      last_mtime_ms REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_label TEXT NOT NULL,
      plan_name TEXT NOT NULL,
      billing_cycle TEXT NOT NULL,
      price_paid REAL NOT NULL,
      list_price REAL,
      currency TEXT NOT NULL DEFAULT 'USD',
      fx_rate_to_usd REAL NOT NULL DEFAULT 1,
      fx_rate_date TEXT,
      tax_vat_percent REAL NOT NULL DEFAULT 0,
      discount_percent REAL NOT NULL DEFAULT 0,
      activated_at TEXT,
      renews_at TEXT,
      expires_at TEXT,
      auto_renew INTEGER NOT NULL DEFAULT 1,
      is_trial INTEGER NOT NULL DEFAULT 0,
      trial_ends_at TEXT,
      shared_pool_group TEXT,
      notes TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(provider, account_id)
    );

    CREATE TABLE IF NOT EXISTS subscription_payments (
      id TEXT PRIMARY KEY,
      subscription_id TEXT NOT NULL,
      paid_at TEXT NOT NULL,
      amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      amount_usd REAL NOT NULL,
      period_start TEXT,
      period_end TEXT,
      source TEXT NOT NULL DEFAULT 'manual'
    );

    CREATE TABLE IF NOT EXISTS agent_task_budgets (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      project_key TEXT NOT NULL,
      provider TEXT NOT NULL,
      account_id TEXT NOT NULL,
      model TEXT NOT NULL,
      decision TEXT NOT NULL,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      tokens_attributed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      resume_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_task_budgets_agent ON agent_task_budgets(agent_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_agent_task_budgets_task ON agent_task_budgets(task_id);`,
  );

  // Safe additive migration for renewal_price column on existing DBs
  const subColsOut = await runSqlite(dbPath, "PRAGMA table_info(subscriptions);", true).catch(() => "[]");
  const subCols = (subColsOut.trim() ? JSON.parse(subColsOut) : []) as Array<{ name?: string }>;
  if (!subCols.some((c) => c.name === "renewal_price")) {
    await runSqlite(dbPath, "ALTER TABLE subscriptions ADD COLUMN renewal_price REAL;").catch(() => {});
  }

  await ensurePrivateFile(dbPath);
  await ensurePrivateFile(`${dbPath}-wal`).catch(() => {});
  await ensurePrivateFile(`${dbPath}-shm`).catch(() => {});

  return dbPath;
}
