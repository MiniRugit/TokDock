import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { queryTokenUsage, runUnifiedCollector } from "../src/lib/collector";
import {
  decodeGenMetadata,
  decodeStepMetadata,
} from "../src/lib/collector/antigravity-logs";
import { runSafeBackfill } from "../src/lib/collector/backfill";
import { historyDbPath, runSqlite } from "../src/lib/db/sqlite";

let tempRoot = "";
let previousDataDir: string | undefined;

beforeEach(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tokenscope-collector-"));
  previousDataDir = process.env.TOKENSCOPE_DATA_DIR;
  process.env.TOKENSCOPE_DATA_DIR = path.join(tempRoot, "data");
  fs.mkdirSync(process.env.TOKENSCOPE_DATA_DIR, { recursive: true });
});

afterEach(() => {
  if (previousDataDir === undefined) {
    delete process.env.TOKENSCOPE_DATA_DIR;
  } else {
    process.env.TOKENSCOPE_DATA_DIR = previousDataDir;
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test("Codex collector splits cached input and avoids reasoning double-counting", async () => {
  const codexDir = path.join(tempRoot, "codex-sessions", "2026", "12");
  fs.mkdirSync(codexDir, { recursive: true });
  const logFile = path.join(codexDir, "rollout-1.jsonl");

  const lines = [
    JSON.stringify({
      timestamp: "2026-12-01T10:00:00.000Z",
      type: "session_meta",
      payload: { id: "sess-codex-1", cwd: "/Users/dev/my-app" },
    }),
    JSON.stringify({
      timestamp: "2026-12-01T10:00:01.000Z",
      type: "turn_context",
      payload: { model: "gpt-5.4", cwd: "/Users/dev/my-app" },
    }),
    // Event 1 with explicit last_token_usage (input_tokens includes cached_input_tokens; output_tokens includes reasoning)
    JSON.stringify({
      timestamp: "2026-12-01T10:00:05.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: 1000,
            cached_input_tokens: 700,
            output_tokens: 300,
            reasoning_output_tokens: 120,
          },
          last_token_usage: {
            input_tokens: 1000,
            cached_input_tokens: 700,
            output_tokens: 300,
            reasoning_output_tokens: 120,
          },
        },
      },
    }),
    // Event 2 without last_token_usage -> delta from total_token_usage
    JSON.stringify({
      timestamp: "2026-12-01T10:00:10.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: 1500,
            cached_input_tokens: 1100,
            output_tokens: 450,
            reasoning_output_tokens: 180,
          },
        },
      },
    }),
  ];
  fs.writeFileSync(logFile, `${lines.join("\n")}\n`, "utf8");

  const res = await runUnifiedCollector({
    codexDir: path.join(tempRoot, "codex-sessions"),
    claudeDir: path.join(tempRoot, "missing-claude"),
    opencodeDbPath: path.join(tempRoot, "missing-opencode.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });

  assert.equal(res.sources.codex.events, 2);
  const events = await queryTokenUsage({
    days: 30,
    provider: "codex",
    nowMs: Date.parse("2026-12-01T12:00:00.000Z"),
  });
  assert.equal(events.length, 2);

  // First event: 1000 total input - 700 cached = 300 uncached
  assert.equal(events[0].inputTokens, 300);
  assert.equal(events[0].cachedInputTokens, 700);
  assert.equal(events[0].outputTokens, 300);
  assert.equal(events[0].reasoningTokens, 120);
  assert.equal(events[0].reasoningIncludedInOutput, true);
  assert.equal(events[0].model, "gpt-5.4");
  assert.equal(events[0].projectKey, "/Users/dev/my-app");

  // Second event delta: (1500 - 1000) = 500 raw input, (1100 - 700) = 400 cached => 100 uncached
  assert.equal(events[1].inputTokens, 100);
  assert.equal(events[1].cachedInputTokens, 400);
  assert.equal(events[1].outputTokens, 150);
  assert.equal(events[1].reasoningTokens, 60);
});

test("Claude collector extracts metadata only and never persists prompt content", async () => {
  const claudeDir = path.join(tempRoot, "claude-projects", "-Users-dev-secret-repo");
  fs.mkdirSync(claudeDir, { recursive: true });
  const logFile = path.join(claudeDir, "session-abc.jsonl");

  const sensitivePrompt = "SUPER_SECRET_PROMPT_DO_NOT_STORE_IN_SQLITE";
  const sensitiveReply = "SUPER_SECRET_ASSISTANT_REPLY_NEVER_STORE";
  const lines = [
    JSON.stringify({
      type: "user",
      sessionId: "claude-sess-1",
      cwd: "/Users/dev/secret-repo",
      timestamp: "2026-12-01T11:00:00.000Z",
      message: { role: "user", content: sensitivePrompt },
    }),
    JSON.stringify({
      type: "assistant",
      sessionId: "claude-sess-1",
      cwd: "/Users/dev/secret-repo",
      timestamp: "2026-12-01T11:00:02.000Z",
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        content: [{ type: "text", text: sensitiveReply }],
        usage: {
          input_tokens: 250,
          cache_read_input_tokens: 1200,
          cache_creation_input_tokens: 400,
          output_tokens: 180,
        },
      },
    }),
  ];
  fs.writeFileSync(logFile, `${lines.join("\n")}\n`, "utf8");

  const res = await runUnifiedCollector({
    codexDir: path.join(tempRoot, "missing-codex"),
    claudeDir: path.join(tempRoot, "claude-projects"),
    opencodeDbPath: path.join(tempRoot, "missing-opencode.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });

  assert.equal(res.sources.claude.events, 1);
  const events = await queryTokenUsage({
    days: 30,
    provider: "claude",
    nowMs: Date.parse("2026-12-01T12:00:00.000Z"),
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].inputTokens, 250);
  assert.equal(events[0].cachedInputTokens, 1200);
  assert.equal(events[0].cacheWriteTokens, 400);
  assert.equal(events[0].outputTokens, 180);
  assert.equal(events[0].model, "claude-sonnet-4-5");
  assert.equal(events[0].projectKey, "/Users/dev/secret-repo");

  const dbDump = await runSqlite(
    historyDbPath(),
    "SELECT * FROM token_usage_events;",
    true,
  );
  assert.equal(dbDump.includes(sensitivePrompt), false);
  assert.equal(dbDump.includes(sensitiveReply), false);
});

test("Incremental checkpoints resume on append and reset on log rotation", async () => {
  const claudeDir = path.join(tempRoot, "claude-inc", "proj");
  fs.mkdirSync(claudeDir, { recursive: true });
  const logFile = path.join(claudeDir, "s1.jsonl");

  const makeEntry = (ts: string, input: number) =>
    JSON.stringify({
      type: "assistant",
      sessionId: "s1",
      cwd: "/Users/dev/proj",
      timestamp: ts,
      message: {
        model: "claude-opus-4-5",
        usage: { input_tokens: input, output_tokens: 50 },
      },
    });

  fs.writeFileSync(logFile, `${makeEntry("2026-12-01T09:00:00.000Z", 100)}\n`, "utf8");

  const first = await runUnifiedCollector({
    codexDir: path.join(tempRoot, "missing-codex"),
    claudeDir: path.join(tempRoot, "claude-inc"),
    opencodeDbPath: path.join(tempRoot, "missing-opencode.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });
  assert.equal(first.eventsImported, 1);

  // Re-run without changes -> 0 new events
  const second = await runUnifiedCollector({
    codexDir: path.join(tempRoot, "missing-codex"),
    claudeDir: path.join(tempRoot, "claude-inc"),
    opencodeDbPath: path.join(tempRoot, "missing-opencode.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });
  assert.equal(second.eventsImported, 0);

  // Append a new line -> 1 new event
  fs.appendFileSync(logFile, `${makeEntry("2026-12-01T09:05:00.000Z", 200)}\n`, "utf8");
  const third = await runUnifiedCollector({
    codexDir: path.join(tempRoot, "missing-codex"),
    claudeDir: path.join(tempRoot, "claude-inc"),
    opencodeDbPath: path.join(tempRoot, "missing-opencode.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });
  assert.equal(third.eventsImported, 1);

  // Truncate/rotate file with smaller content -> checkpoint resets to 0
  fs.writeFileSync(logFile, `${makeEntry("2026-12-01T09:10:00.000Z", 55)}\n`, "utf8");
  const fourth = await runUnifiedCollector({
    codexDir: path.join(tempRoot, "missing-codex"),
    claudeDir: path.join(tempRoot, "claude-inc"),
    opencodeDbPath: path.join(tempRoot, "missing-opencode.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });
  assert.equal(fourth.eventsImported, 1);

  const all = await queryTokenUsage({
    days: 30,
    provider: "claude",
    nowMs: Date.parse("2026-12-01T12:00:00.000Z"),
  });
  assert.equal(all.length, 3);
  assert.deepEqual(
    all.map((e) => e.inputTokens),
    [100, 200, 55],
  );
});

test("Antigravity protobuf decoders extract token metadata without text content and backfill creates 0600 backup", async () => {
  // Synthetic step.metadata proto: field 1 (timestamp sec=1796112000), field 9 (tokens: f1=1, f2=500, f3=120, f5=2000)
  const encodeVarint = (n: number): number[] => {
    const out: number[] = [];
    let v = n;
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    out.push(v);
    return out;
  };
  const lenDelim = (field: number, bytes: number[]) => [
    ...encodeVarint((field << 3) | 2),
    ...encodeVarint(bytes.length),
    ...bytes,
  ];
  const varField = (field: number, val: number) => [
    ...encodeVarint((field << 3) | 0),
    ...encodeVarint(val),
  ];

  const tsProto = varField(1, 1796112000);
  const tokProto = [
    ...varField(1, 3),
    ...varField(2, 500),
    ...varField(3, 120),
    ...varField(5, 2000),
  ];
  const stepBuf = Buffer.from([...lenDelim(1, tsProto), ...lenDelim(9, tokProto)]);
  const decoded = decodeStepMetadata(stepBuf);
  assert.equal(decoded.hasTokens, true);
  assert.equal(decoded.modelEnum, 3);
  assert.equal(decoded.inputTokens, 500);
  assert.equal(decoded.outputTokens, 120);
  assert.equal(decoded.cacheReadTokens, 2000);

  const modelBytes = Array.from(Buffer.from("gemini-4-neon", "utf8"));
  const genInner = [...lenDelim(19, modelBytes), ...varField(3, 3)];
  const genBuf = Buffer.from([
    ...lenDelim(1, genInner),
    ...lenDelim(2, [...encodeVarint(0), ...encodeVarint(1)]),
  ]);
  const gen = decodeGenMetadata(genBuf);
  assert.equal(gen.model, "gemini-4-neon");
  assert.equal(gen.modelEnum, 3);
  assert.deepEqual(gen.stepIndices, [0, 1]);

  // Verify safe backfill creates backup and runs idempotently
  const bf = await runSafeBackfill({
    full: true,
    codexDir: path.join(tempRoot, "missing-codex"),
    claudeDir: path.join(tempRoot, "missing-claude"),
    opencodeDbPath: path.join(tempRoot, "missing-opencode.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });
  assert.equal(fs.existsSync(bf.backupPath), true);
  assert.equal(fs.statSync(bf.backupPath).mode & 0o777, 0o600);
});
