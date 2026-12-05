import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { aggregateCostsByProjectAndModel } from "../src/lib/analytics/costs";
import {
  computeDailyBudget,
  computeWindowPace,
} from "../src/lib/analytics/pacing";
import {
  pruneHistory,
  queryHistory,
  recordSnapshots,
} from "../src/lib/history/store";
import type { ProviderSnapshot, UsageWindow } from "../src/lib/providers/types";

const TEST_ROOT = join(process.cwd(), ".tokenscope", "test-artifacts");

test("computeWindowPace and computeDailyBudget predict exhaustion and daily target", () => {
  const nowMs = Date.parse("2026-12-03T12:00:00Z");
  // 7-day window resetting in 3.5 days (halfway through the week), 60% used -> ahead of pace
  const weekly: UsageWindow = {
    id: "weekly",
    label: "Weekly",
    kind: "weekly",
    usedPercent: 60,
    remainingPercent: 40,
    unit: "percent",
    resetsAt: "2026-12-07T00:00:00Z",
    limitWindowSeconds: 7 * 24 * 3600,
  };

  const pace = computeWindowPace(weekly, nowMs);
  assert.ok(pace);
  assert.equal(pace.expectedUsedPercent, 50);
  assert.equal(pace.actualUsedPercent, 60);
  assert.equal(pace.deltaPercent, 10);
  assert.equal(pace.stage, "ahead");
  assert.equal(pace.willLastToReset, false);
  assert.ok(pace.etaSeconds && pace.etaSeconds > 0);
  assert.ok(pace.exhaustsAt);

  const budget = computeDailyBudget(weekly, nowMs);
  assert.ok(budget);
  assert.equal(budget.remainingDays, 4);
  assert.equal(budget.dailyPercentBudget, 10);
});

test("SQLite history prunes old points by configurable retentionDays", async () => {
  await mkdir(TEST_ROOT, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(TEST_ROOT, "sqlite-ret-"));
  const prev = process.env.TOKENSCOPE_DATA_DIR;
  process.env.TOKENSCOPE_DATA_DIR = dir;

  try {
    const nowMs = Date.parse("2026-12-01T12:00:00Z");
    const oldMs = nowMs - 10 * 24 * 60 * 60 * 1000;
    const snap: ProviderSnapshot = {
      provider: "codex",
      category: "subscription",
      account: { id: "codex-1", label: "Codex" },
      fetchedAt: new Date(oldMs).toISOString(),
      status: "ok",
      windows: [
        {
          id: "5h",
          label: "5h",
          kind: "session_5h",
          usedPercent: 15,
          remainingPercent: 85,
          unit: "percent",
        },
      ],
      raw: {},
    };

    await recordSnapshots([snap], oldMs, 30);
    await recordSnapshots([snap], nowMs, 30);
    assert.equal((await queryHistory({ days: 30, nowMs })).length, 2);

    await pruneHistory(5, nowMs);
    assert.equal((await queryHistory({ days: 30, nowMs })).length, 1);
  } finally {
    if (prev === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
});

test("aggregateCostsByProjectAndModel aggregates Vertex AI project & model breakdown", async () => {
  const vertexSnap: ProviderSnapshot = {
    provider: "vertexai",
    category: "api_quota",
    account: { id: "vertex-proj-1", label: "Demo AI (proj-1)" },
    fetchedAt: "2026-12-01T12:00:00Z",
    status: "ok",
    windows: [
      {
        id: "vertex-tokens-30d",
        label: "30d Tokens",
        kind: "monthly",
        used: 2000,
        unit: "tokens",
        note: "In: 1,000 · Out: 1,000 · Models: gemini-3.1-flash-lite, gemini-3.8-flash",
      },
    ],
    raw: {
      total_input_tokens_30d: 1000,
      total_output_tokens_30d: 1000,
      estimated_spend_usd_30d: 0.25,
    },
  };

  const result = await aggregateCostsByProjectAndModel([vertexSnap]);
  assert.ok(result.byProject.some((p) => p.key === "vertexai:vertex-proj-1" && p.spendUsd === 0.25));
  assert.ok(result.byModel.some((m) => m.label === "gemini-3.1-flash-lite"));
  assert.ok(result.byModel.some((m) => m.label === "gemini-3.8-flash"));
});
