import { createHash } from "node:crypto";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { CollectorCheckpoint, TokenUsageEvent } from "./types";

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
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      out.push(full);
    }
  }
  return out.sort();
}

export function parseClaudeJsonlLines(
  lines: string[],
  filePath: string,
  accountId = "claude-local",
): TokenUsageEvent[] {
  const events: TokenUsageEvent[] = [];
  const fallbackProject = basename(dirname(filePath)) || "claude-local";
  const fallbackSession = basename(filePath, ".jsonl");

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const msg =
      record.message && typeof record.message === "object"
        ? (record.message as Record<string, unknown>)
        : undefined;
    const usage =
      msg?.usage && typeof msg.usage === "object"
        ? (msg.usage as Record<string, unknown>)
        : undefined;
    if (!usage) continue;

    const input = Number(usage.input_tokens ?? 0);
    const output = Number(usage.output_tokens ?? 0);
    const cachedInput = Number(usage.cache_read_input_tokens ?? 0);
    const cacheWrite = Number(usage.cache_creation_input_tokens ?? 0);
    if (input + output + cachedInput + cacheWrite === 0) continue;

    const ts =
      typeof record.timestamp === "string" && record.timestamp.trim()
        ? record.timestamp.trim()
        : new Date().toISOString();
    const model =
      typeof msg?.model === "string" && msg.model.trim()
        ? msg.model.trim()
        : "claude-sonnet-4";
    const sessionId =
      typeof record.sessionId === "string" && record.sessionId.trim()
        ? record.sessionId.trim()
        : fallbackSession;
    const projectKey =
      typeof record.cwd === "string" && record.cwd.trim()
        ? record.cwd.trim()
        : fallbackProject;
    const msgId =
      (typeof msg?.id === "string" && msg.id.trim()) ||
      (typeof record.uuid === "string" && record.uuid.trim()) ||
      createHash("sha256")
        .update(`${sessionId}:${ts}:${model}:${input}:${output}:${cachedInput}`)
        .digest("hex")
        .slice(0, 20);

    events.push({
      eventKey: `claude:${msgId}`,
      timestamp: ts,
      date: ts.slice(0, 10),
      provider: "claude",
      accountId,
      projectKey,
      sessionId,
      model,
      inputTokens: Math.max(0, input),
      outputTokens: Math.max(0, output),
      cachedInputTokens: Math.max(0, cachedInput),
      cacheWriteTokens: Math.max(0, cacheWrite),
      reasoningTokens: 0,
      reasoningIncludedInOutput: true,
      source: "claude-projects-jsonl",
    });
  }

  return events;
}

export async function collectClaudeLogs(
  checkpoints: Map<string, CollectorCheckpoint>,
  projectsDir = join(homedir(), ".claude", "projects"),
): Promise<{
  events: TokenUsageEvent[];
  nextCheckpoints: CollectorCheckpoint[];
  filesScanned: number;
}> {
  const files = await walkJsonl(projectsDir);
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
      const parsed = parseClaudeJsonlLines(completeText.split("\n"), filePath);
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
