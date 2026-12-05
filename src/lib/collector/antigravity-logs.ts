import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { runSqlite } from "@/lib/db/sqlite";
import type { CollectorCheckpoint, TokenUsageEvent } from "./types";

interface ProtoField {
  field: number;
  wireType: number;
  varint?: number;
  bytes?: Buffer;
}

function decodeVarint(buf: Buffer, offset: number): [number, number] {
  let result = 0;
  let multiplier = 1;
  let pos = offset;
  while (pos < buf.length) {
    const byte = buf[pos];
    pos += 1;
    result += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) {
      return [result, pos];
    }
    multiplier *= 128;
    if (pos - offset > 10) {
      throw new Error("Varint overflow");
    }
  }
  throw new Error("Truncated varint");
}

export function parseProtoFields(buf: Buffer): ProtoField[] {
  const fields: ProtoField[] = [];
  let offset = 0;
  while (offset < buf.length) {
    let tag: number;
    try {
      [tag, offset] = decodeVarint(buf, offset);
    } catch {
      break;
    }
    const wireType = tag & 0x7;
    const field = tag >> 3;
    if (wireType === 0) {
      try {
        const [varint, nextOffset] = decodeVarint(buf, offset);
        offset = nextOffset;
        fields.push({ field, wireType, varint });
      } catch {
        break;
      }
    } else if (wireType === 2) {
      try {
        const [len, nextOffset] = decodeVarint(buf, offset);
        if (nextOffset + len > buf.length) break;
        const bytes = buf.subarray(nextOffset, nextOffset + len);
        offset = nextOffset + len;
        fields.push({ field, wireType, bytes });
      } catch {
        break;
      }
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      break;
    }
  }
  return fields;
}

function parseTimestampFromProto(buf: Buffer): string | undefined {
  let sec = 0;
  for (const f of parseProtoFields(buf)) {
    if (f.field === 1 && f.wireType === 0 && f.varint !== undefined) {
      sec = f.varint;
    }
  }
  if (sec <= 0) return undefined;
  return new Date(sec * 1000).toISOString();
}

export function decodeGenMetadata(buf: Buffer): {
  model?: string;
  modelEnum?: number;
  stepIndices: number[];
} {
  let model: string | undefined;
  let modelEnum: number | undefined;
  const stepIndices: number[] = [];

  for (const f of parseProtoFields(buf)) {
    if (f.field === 1 && f.wireType === 2 && f.bytes) {
      for (const sf of parseProtoFields(f.bytes)) {
        if (sf.field === 19 && sf.wireType === 2 && sf.bytes) {
          model = sf.bytes.toString("utf8").trim();
        } else if (sf.field === 21 && sf.wireType === 2 && sf.bytes && !model) {
          model = sf.bytes.toString("utf8").trim();
        } else if (sf.field === 3 && sf.wireType === 0 && sf.varint !== undefined) {
          modelEnum = sf.varint;
        }
      }
    } else if (f.field === 2 && f.wireType === 2 && f.bytes) {
      let off = 0;
      while (off < f.bytes.length) {
        try {
          const [idx, next] = decodeVarint(f.bytes, off);
          stepIndices.push(idx);
          off = next;
        } catch {
          break;
        }
      }
    }
  }
  return { model, modelEnum, stepIndices };
}

export function decodeStepMetadata(buf: Buffer): {
  timestamp?: string;
  modelEnum?: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  hasTokens: boolean;
} {
  let timestamp: string | undefined;
  let modelEnum: number | undefined;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let hasTokens = false;

  for (const f of parseProtoFields(buf)) {
    if (f.field === 1 && f.wireType === 2 && f.bytes) {
      timestamp = parseTimestampFromProto(f.bytes);
    } else if (f.field === 9 && f.wireType === 2 && f.bytes) {
      hasTokens = true;
      for (const tf of parseProtoFields(f.bytes)) {
        if (tf.wireType !== 0 || tf.varint === undefined) continue;
        if (tf.field === 1) modelEnum = tf.varint;
        else if (tf.field === 2) inputTokens = tf.varint;
        else if (tf.field === 3) outputTokens = tf.varint;
        else if (tf.field === 5) cacheReadTokens = tf.varint;
      }
    }
  }

  return {
    timestamp,
    modelEnum,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    hasTokens,
  };
}

async function loadConversationProjects(
  summariesDbPath: string,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    await stat(summariesDbPath);
    const out = await runSqlite(
      summariesDbPath,
      "SELECT conversation_id, workspace_uris FROM conversation_summaries;",
      true,
    );
    const rows = (out.trim() ? JSON.parse(out) : []) as Array<{
      conversation_id?: string;
      workspace_uris?: string;
    }>;
    for (const r of rows) {
      if (!r.conversation_id || !r.workspace_uris) continue;
      try {
        const uris = JSON.parse(r.workspace_uris) as unknown;
        if (Array.isArray(uris) && typeof uris[0] === "string") {
          map.set(r.conversation_id, uris[0].replace(/^file:\/\//, ""));
        }
      } catch {
        // ignore invalid uri json
      }
    }
  } catch {
    // summaries db optional
  }
  return map;
}

export async function collectAntigravityLogs(
  checkpoints: Map<string, CollectorCheckpoint>,
  antigravityDir = join(homedir(), ".gemini", "antigravity"),
): Promise<{
  events: TokenUsageEvent[];
  nextCheckpoints: CollectorCheckpoint[];
  filesScanned: number;
}> {
  const convDir = join(antigravityDir, "conversations");
  let entries: string[];
  try {
    entries = (await readdir(convDir))
      .filter((f) => f.endsWith(".db"))
      .sort();
  } catch {
    return { events: [], nextCheckpoints: [], filesScanned: 0 };
  }

  const projects = await loadConversationProjects(
    join(antigravityDir, "conversation_summaries.db"),
  );
  const events: TokenUsageEvent[] = [];
  const nextCheckpoints: CollectorCheckpoint[] = [];

  for (const file of entries) {
    const dbPath = join(convDir, file);
    let st;
    try {
      st = await stat(dbPath);
    } catch {
      continue;
    }

    const prev = checkpoints.get(dbPath);
    if (
      prev &&
      prev.inode === st.ino &&
      prev.byteOffset === st.size &&
      prev.lastMtimeMs === st.mtimeMs
    ) {
      continue;
    }

    const convId = file.replace(/\.db$/, "");
    const projectKey = projects.get(convId) ?? "antigravity-local";

    try {
      const [genOut, stepsOut] = await Promise.all([
        runSqlite(dbPath, "SELECT hex(data) as hex_data FROM gen_metadata;", true),
        runSqlite(
          dbPath,
          "SELECT idx, hex(metadata) as hex_meta FROM steps WHERE metadata IS NOT NULL ORDER BY idx;",
          true,
        ),
      ]);

      const stepModel = new Map<number, string>();
      const enumModel = new Map<number, string>();

      const genRows = (genOut.trim() ? JSON.parse(genOut) : []) as Array<{
        hex_data?: string;
      }>;
      for (const r of genRows) {
        if (!r.hex_data) continue;
        const decoded = decodeGenMetadata(Buffer.from(r.hex_data, "hex"));
        if (decoded.model && decoded.modelEnum !== undefined) {
          enumModel.set(decoded.modelEnum, decoded.model);
        }
        if (decoded.model) {
          for (const sidx of decoded.stepIndices) {
            stepModel.set(sidx, decoded.model);
          }
        }
      }

      const stepRows = (stepsOut.trim() ? JSON.parse(stepsOut) : []) as Array<{
        idx: number;
        hex_meta?: string;
      }>;
      for (const row of stepRows) {
        if (!row.hex_meta) continue;
        const step = decodeStepMetadata(Buffer.from(row.hex_meta, "hex"));
        if (!step.hasTokens) continue;
        if (step.inputTokens + step.outputTokens + step.cacheReadTokens === 0) {
          continue;
        }
        const model =
          stepModel.get(row.idx) ??
          (step.modelEnum !== undefined
            ? enumModel.get(step.modelEnum)
            : undefined) ??
          "gemini-internal-model";
        const ts = step.timestamp ?? new Date(st.mtimeMs).toISOString();
        const eventKey = createHash("sha256")
          .update(`antigravity:${convId}:${row.idx}:${model}:${step.inputTokens}:${step.outputTokens}:${step.cacheReadTokens}`)
          .digest("hex")
          .slice(0, 24);

        events.push({
          eventKey,
          timestamp: ts,
          date: ts.slice(0, 10),
          provider: "antigravity",
          // Local .db files do not bind steps to one of the 3 Google AI Pro emails
          accountId: "antigravity-unknown",
          projectKey,
          sessionId: convId,
          model,
          inputTokens: step.inputTokens,
          outputTokens: step.outputTokens,
          cachedInputTokens: step.cacheReadTokens,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          reasoningIncludedInOutput: true,
          source: "antigravity-conversations-db",
        });
      }

      nextCheckpoints.push({
        sourcePath: dbPath,
        inode: st.ino,
        byteOffset: st.size,
        lastMtimeMs: st.mtimeMs,
      });
    } catch {
      // Skip locked or unreadable conversation DB without aborting run
    }
  }

  return { events, nextCheckpoints, filesScanned: entries.length };
}
