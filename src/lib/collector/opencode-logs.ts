import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { assertRegularFileNoFollow } from "@/lib/security/fs";
import type { CollectorCheckpoint, TokenUsageEvent } from "./types";

const execFileAsync = promisify(execFile);

interface OpenCodeStepRow {
  part_id?: string;
  time_created?: number;
  session_id?: string;
  directory?: string;
  model_id?: string;
  input_tokens?: number;
  output_tokens?: number;
  reasoning_tokens?: number;
  cache_read?: number;
  cache_write?: number;
  cost?: number;
}

export async function collectOpenCodeLogs(
  checkpoints: Map<string, CollectorCheckpoint>,
  dbPath = join(homedir(), ".local", "share", "opencode", "opencode.db"),
): Promise<{
  events: TokenUsageEvent[];
  nextCheckpoints: CollectorCheckpoint[];
  filesScanned: number;
}> {
  let st;
  try {
    await assertRegularFileNoFollow(dbPath);
    st = await stat(dbPath);
  } catch {
    return { events: [], nextCheckpoints: [], filesScanned: 0 };
  }

  const prev = checkpoints.get(dbPath);
  if (prev && prev.inode === st.ino && prev.lastMtimeMs === st.mtimeMs) {
    return { events: [], nextCheckpoints: [], filesScanned: 1 };
  }

  // Incremental filter by last processed timestamp stored in byteOffset (epoch ms)
  const sinceMs = prev && prev.inode === st.ino ? prev.byteOffset : 0;
  const sql = `
    SELECT
      p.id AS part_id,
      p.time_created AS time_created,
      p.session_id AS session_id,
      COALESCE(s.directory, 'opencode-local') AS directory,
      COALESCE(json_extract(m.data, '$.modelID'), 'opencode-free') AS model_id,
      COALESCE(json_extract(p.data, '$.tokens.input'), 0) AS input_tokens,
      COALESCE(json_extract(p.data, '$.tokens.output'), 0) AS output_tokens,
      COALESCE(json_extract(p.data, '$.tokens.reasoning'), 0) AS reasoning_tokens,
      COALESCE(json_extract(p.data, '$.tokens.cache.read'), 0) AS cache_read,
      COALESCE(json_extract(p.data, '$.tokens.cache.write'), 0) AS cache_write,
      COALESCE(json_extract(p.data, '$.cost'), 0) AS cost
    FROM part p
    LEFT JOIN message m ON m.id = p.message_id
    LEFT JOIN session s ON s.id = p.session_id
    WHERE json_extract(p.data, '$.type') = 'step-finish'
      AND p.time_created > ${Math.floor(sinceMs)}
    ORDER BY p.time_created ASC
    LIMIT 2000;
  `;

  try {
    const { stdout } = await execFileAsync("sqlite3", ["-json", dbPath, sql], {
      timeout: 8_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const rows = (stdout.trim() ? JSON.parse(stdout) : []) as OpenCodeStepRow[];
    const events: TokenUsageEvent[] = [];
    let maxTs = sinceMs;

    for (const r of rows) {
      if (!r.part_id) continue;
      const tsMs = Number(r.time_created ?? 0);
      if (tsMs > maxTs) maxTs = tsMs;
      const iso = tsMs > 0 ? new Date(tsMs).toISOString() : new Date().toISOString();
      const input = Math.max(0, Number(r.input_tokens ?? 0));
      const output = Math.max(0, Number(r.output_tokens ?? 0));
      const reasoning = Math.max(0, Number(r.reasoning_tokens ?? 0));
      const cached = Math.max(0, Number(r.cache_read ?? 0));
      const cacheWrite = Math.max(0, Number(r.cache_write ?? 0));
      if (input + output + cached + cacheWrite === 0) continue;

      events.push({
        eventKey: `opencode:${r.part_id}`,
        timestamp: iso,
        date: iso.slice(0, 10),
        provider: "opencode",
        accountId: "opencode-free-local",
        projectKey: r.directory || "opencode-local",
        sessionId: r.session_id || "opencode-session",
        model: r.model_id || "opencode-free",
        inputTokens: input,
        outputTokens: output,
        cachedInputTokens: cached,
        cacheWriteTokens: cacheWrite,
        reasoningTokens: reasoning,
        reasoningIncludedInOutput: true,
        reportedCostUsd: Number(r.cost ?? 0),
        source: "opencode-sqlite",
      });
    }

    return {
      events,
      nextCheckpoints: [
        {
          sourcePath: dbPath,
          inode: st.ino,
          byteOffset: maxTs,
          lastMtimeMs: st.mtimeMs,
        },
      ],
      filesScanned: 1,
    };
  } catch {
    return { events: [], nextCheckpoints: [], filesScanned: 1 };
  }
}
