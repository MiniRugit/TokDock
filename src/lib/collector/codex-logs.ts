import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { CollectorCheckpoint, TokenUsageEvent } from "./types";

const execFileAsync = promisify(execFile);

async function walkJsonl(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkJsonl(full)));
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".jsonl") || entry.name.endsWith(".jsonl.zst"))
    ) {
      out.push(full);
    }
  }
  return out.sort();
}

export function parseCodexJsonlLines(
  lines: string[],
  filePath: string,
  accountId = "codex-local",
): TokenUsageEvent[] {
  const events: TokenUsageEvent[] = [];
  let sessionId = createHash("sha256").update(filePath).digest("hex").slice(0, 12);
  let projectKey = "codex-local";
  let currentModel = "gpt-5-codex";
  let prevTotalInput = 0;
  let prevTotalCached = 0;
  let prevTotalOutput = 0;
  let prevTotalReasoning = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim();
    if (!line) continue;

    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const type = typeof record.type === "string" ? record.type : "";
    const payload =
      record.payload && typeof record.payload === "object"
        ? (record.payload as Record<string, unknown>)
        : undefined;

    if (type === "session_meta" && payload) {
      if (typeof payload.id === "string" && payload.id.trim()) {
        sessionId = payload.id.trim();
      }
      if (typeof payload.cwd === "string" && payload.cwd.trim()) {
        projectKey = payload.cwd.trim();
      }
      continue;
    }

    if (type === "turn_context" && payload) {
      if (typeof payload.model === "string" && payload.model.trim()) {
        currentModel = payload.model.trim();
      }
      if (typeof payload.cwd === "string" && payload.cwd.trim()) {
        projectKey = payload.cwd.trim();
      }
      continue;
    }

    if (type === "event_msg" && payload?.type === "token_count") {
      const info =
        payload.info && typeof payload.info === "object"
          ? (payload.info as Record<string, unknown>)
          : undefined;
      if (!info) continue;

      const last =
        info.last_token_usage && typeof info.last_token_usage === "object"
          ? (info.last_token_usage as Record<string, unknown>)
          : undefined;
      const total =
        info.total_token_usage && typeof info.total_token_usage === "object"
          ? (info.total_token_usage as Record<string, unknown>)
          : undefined;

      let rawInput = 0;
      let cachedInput = 0;
      let cacheWrite = 0;
      let output = 0;
      let reasoning = 0;

      if (last) {
        rawInput = Number(last.input_tokens ?? 0);
        cachedInput = Number(last.cached_input_tokens ?? 0);
        cacheWrite = Number(last.cache_write_input_tokens ?? 0);
        output = Number(last.output_tokens ?? 0);
        reasoning = Number(last.reasoning_output_tokens ?? 0);
        if (total) {
          prevTotalInput = Math.max(prevTotalInput, Number(total.input_tokens ?? 0));
          prevTotalCached = Math.max(prevTotalCached, Number(total.cached_input_tokens ?? 0));
          prevTotalOutput = Math.max(prevTotalOutput, Number(total.output_tokens ?? 0));
          prevTotalReasoning = Math.max(prevTotalReasoning, Number(total.reasoning_output_tokens ?? 0));
        }
      } else if (total) {
        const tIn = Number(total.input_tokens ?? 0);
        const tCached = Number(total.cached_input_tokens ?? 0);
        const tOut = Number(total.output_tokens ?? 0);
        const tReason = Number(total.reasoning_output_tokens ?? 0);
        rawInput = Math.max(0, tIn - prevTotalInput);
        cachedInput = Math.max(0, tCached - prevTotalCached);
        output = Math.max(0, tOut - prevTotalOutput);
        reasoning = Math.max(0, tReason - prevTotalReasoning);
        prevTotalInput = tIn;
        prevTotalCached = tCached;
        prevTotalOutput = tOut;
        prevTotalReasoning = tReason;
      }

      if (rawInput + output + cachedInput + cacheWrite === 0) continue;

      const ts =
        typeof record.timestamp === "string" && record.timestamp.trim()
          ? record.timestamp.trim()
          : new Date().toISOString();
      const date = ts.slice(0, 10);
      const uncachedInput = Math.max(0, rawInput - cachedInput);
      const reasoningIncluded =
        info.last_usage_includes_reasoning === false ? false : true;
      const eventKey = createHash("sha256")
        .update(`codex:${sessionId}:${ts}:${rawInput}:${output}:${cachedInput}`)
        .digest("hex")
        .slice(0, 24);

      events.push({
        eventKey: `codex:${eventKey}`,
        timestamp: ts,
        date,
        provider: "codex",
        accountId,
        projectKey,
        sessionId,
        model: currentModel,
        inputTokens: uncachedInput,
        outputTokens: output,
        cachedInputTokens: cachedInput,
        cacheWriteTokens: cacheWrite,
        reasoningTokens: reasoning,
        reasoningIncludedInOutput: reasoningIncluded,
        source: "codex-sessions-jsonl",
      });
    }
  }

  return events;
}

export async function collectCodexLogs(
  checkpoints: Map<string, CollectorCheckpoint>,
  sessionsDir = join(homedir(), ".codex", "sessions"),
): Promise<{
  events: TokenUsageEvent[];
  nextCheckpoints: CollectorCheckpoint[];
  filesScanned: number;
}> {
  const files = await walkJsonl(sessionsDir);
  const events: TokenUsageEvent[] = [];
  const nextCheckpoints: CollectorCheckpoint[] = [];

  for (const filePath of files) {
    let st;
    try {
      st = await stat(filePath);
    } catch {
      continue;
    }

    const prev = checkpoints.get(filePath);
    const rotated =
      !prev || prev.inode !== st.ino || st.size < prev.byteOffset;
    const offset = rotated ? 0 : prev.byteOffset;

    if (!rotated && st.size === offset && st.mtimeMs === prev.lastMtimeMs) {
      continue;
    }

    if (filePath.endsWith(".jsonl.zst")) {
      if (prev && prev.inode === st.ino && prev.lastMtimeMs === st.mtimeMs && prev.byteOffset === st.size) {
        continue;
      }
      try {
        const { stdout } = await execFileAsync("zstd", ["-dc", filePath], {
          timeout: 15_000,
          maxBuffer: 64 * 1024 * 1024,
        });
        const parsed = parseCodexJsonlLines(stdout.split("\n"), filePath);
        events.push(...parsed);
        nextCheckpoints.push({
          sourcePath: filePath,
          inode: st.ino,
          byteOffset: st.size,
          lastMtimeMs: st.mtimeMs,
        });
      } catch {
        // zstd binary unavailable or corrupt archive: skip gracefully without failing collection
      }
      continue;
    }

    const handle = await open(filePath, "r");
    try {
      const bytesToRead = Math.max(0, st.size - offset);
      if (bytesToRead === 0) continue;
      const buf = Buffer.allocUnsafe(bytesToRead);
      const { bytesRead } = await handle.read(buf, 0, bytesToRead, offset);
      const chunk = buf.subarray(0, bytesRead).toString("utf8");
      const lastNewline = chunk.lastIndexOf("\n");
      if (lastNewline < 0) continue;

      const completeText = chunk.slice(0, lastNewline + 1);
      const completeBytes = Buffer.byteLength(completeText, "utf8");
      const parsed = parseCodexJsonlLines(completeText.split("\n"), filePath);
      events.push(...parsed);

      nextCheckpoints.push({
        sourcePath: filePath,
        inode: st.ino,
        byteOffset: offset + completeBytes,
        lastMtimeMs: st.mtimeMs,
      });
    } finally {
      await handle.close();
    }
  }

  return { events, nextCheckpoints, filesScanned: files.length };
}
