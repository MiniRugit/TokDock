import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { assertRegularFileNoFollow } from "@/lib/security/fs";
import { isRecord } from "../jwt";
import { ProviderError } from "../types";

const execFileAsync = promisify(execFile);
const ACCESS_TOKEN_KEY = "cursorAuth/accessToken";
const EMAIL_KEY = "cursorAuth/cachedEmail";
const PLAN_KEY = "cursorAuth/stripeMembershipType";

export interface CursorCredentials {
  accessToken: string;
  email?: string;
  plan?: string;
  source: "env" | "state.vscdb" | "stored";
}

function textValue(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();

  if (!trimmed) {
    return undefined;
  }

  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);

      return typeof parsed === "string" ? parsed.trim() || undefined : undefined;
    } catch {
      return trimmed;
    }
  }

  return trimmed;
}

function stateDbCandidates(): string[] {
  const configured = process.env.CURSOR_STATE_DB?.trim();

  if (configured) {
    return [configured];
  }

  return [
    join(
      homedir(),
      "Library",
      "Application Support",
      "Cursor",
      "User",
      "globalStorage",
      "state.vscdb",
    ),
    join(homedir(), ".config", "Cursor", "User", "globalStorage", "state.vscdb"),
  ];
}

function isMissingDatabaseError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);

  return /unable to open database|no such file|does not exist|ENOENT/i.test(
    message,
  );
}

async function readStateValues(
  dbPath: string,
): Promise<Record<string, string>> {
  await assertRegularFileNoFollow(dbPath);
  const { stdout } = await execFileAsync(
    "sqlite3",
    [
      "-readonly",
      "-json",
      dbPath,
      `SELECT key, value FROM ItemTable WHERE key IN ('${ACCESS_TOKEN_KEY}', '${EMAIL_KEY}', '${PLAN_KEY}')`,
    ],
    { timeout: 5_000, maxBuffer: 1024 * 1024 },
  );

  if (!stdout.trim()) {
    return {};
  }

  let rows: unknown;

  try {
    rows = JSON.parse(stdout);
  } catch {
    throw new ProviderError("error", "Cursor state database returned invalid JSON");
  }

  if (!Array.isArray(rows)) {
    return {};
  }

  const values: Record<string, string> = {};

  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }

    const key = typeof row.key === "string" ? row.key : undefined;
    const value = textValue(row.value);

    if (key && value) {
      values[key] = value;
    }
  }

  return values;
}

export async function readCursorCredentials(): Promise<CursorCredentials> {
  const envToken = process.env.CURSOR_ACCESS_TOKEN?.trim();

  if (envToken) {
    return { accessToken: envToken, source: "env" };
  }

  let lastError: unknown;

  for (const dbPath of stateDbCandidates()) {
    try {
      const values = await readStateValues(dbPath);
      const accessToken = values[ACCESS_TOKEN_KEY];

      if (!accessToken) {
        continue;
      }

      return {
        accessToken,
        email: values[EMAIL_KEY],
        plan: values[PLAN_KEY],
        source: "state.vscdb",
      };
    } catch (error) {
      if (!isMissingDatabaseError(error)) {
        lastError = error;
      }
    }
  }

  if (lastError) {
    throw new ProviderError("error", "Cursor state database could not be read");
  }

  throw new ProviderError(
    "not_connected",
    "Cursor session not found; open Cursor once to create its local session",
  );
}
