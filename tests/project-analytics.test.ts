import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  computeProjectAnalytics,
  exportPublicProjectMarkdown,
  sanitizePublicProjectName,
} from "../src/lib/analytics/projects";
import { runUnifiedCollector } from "../src/lib/collector";

let tempRoot = "";
let previousDataDir: string | undefined;

beforeEach(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tokenscope-projects-"));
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

test("Project Analytics aggregates tokens/cost per project and sanitizes public exports", async () => {
  assert.equal(sanitizePublicProjectName("/Users/alice/Projects/SecretApp"), "SecretApp");
  assert.equal(sanitizePublicProjectName("alice@example.com"), "al***@e***.com");

  const claudeDir = path.join(tempRoot, "claude", "proj");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(
    path.join(claudeDir, "s1.jsonl"),
    JSON.stringify({
      type: "assistant",
      sessionId: "sess-1",
      cwd: "/Users/alice/Projects/AwesomeOSS",
      timestamp: "2026-12-01T10:00:00.000Z",
      message: {
        model: "claude-sonnet-5",
        usage: { input_tokens: 1_000_000, output_tokens: 500_000 },
      },
    }) + "\n",
    "utf8",
  );

  for (const [index, project] of ["agisci-come-revisore", "leggi-passaggio-iniziale"].entries()) {
    fs.appendFileSync(
      path.join(claudeDir, "s1.jsonl"),
      JSON.stringify({
        type: "assistant",
        sessionId: `prompt-fixture-${index}`,
        cwd: `/workspace/${project}`,
        timestamp: "2026-12-01T10:00:00.000Z",
        message: { model: "claude-sonnet-5", usage: { input_tokens: 10, output_tokens: 10 } },
      }) + "\n",
    );
  }

  await runUnifiedCollector({
    codexDir: path.join(tempRoot, "missing-codex"),
    claudeDir: path.join(tempRoot, "claude"),
    opencodeDbPath: path.join(tempRoot, "missing-oc.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });

  const pubReport = await computeProjectAnalytics({
    days: 30,
    sanitizedPublic: true,
    nowMs: Date.parse("2026-12-01T12:00:00.000Z"),
  });
  assert.equal(pubReport.totalProjects, 2);
  const other = pubReport.projects.find((project) => project.projectKey === "Altro");
  assert.equal(other?.events, 2);
  assert.equal(other?.totalTokens, 40);
  assert.equal(pubReport.projects[0].projectKey, "AwesomeOSS");
  assert.equal(pubReport.projects[0].gitBranch, undefined);
  assert.equal(pubReport.projects[0].estimatedApiUsd, 7);

  const md = exportPublicProjectMarkdown(pubReport);
  assert.equal(md.includes("/Users/alice"), false);
  assert.equal(md.includes("AwesomeOSS"), true);
});
