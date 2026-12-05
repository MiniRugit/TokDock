import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { evaluateBudgetStatus } from "../src/lib/budget/guard";
import { recommendRoute } from "../src/lib/router/engine";
import { updateSettings } from "../src/lib/settings/store";
import { upsertSubscription } from "../src/lib/subscriptions/store";

let tempRoot = "";
let previousDataDir: string | undefined;

beforeEach(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tokenscope-budget-"));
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

test("Strict Zero Cost Budget Mode flags paid spend and enforces zero-cost routing", async () => {
  await updateSettings({
    budgetMode: {
      preset: "strict_zero",
      monthlyCapUsd: 0,
      perProjectCaps: {},
      strictZeroCostGuard: true,
    },
  });

  await upsertSubscription({
    provider: "codex",
    accountId: "local",
    accountLabel: "Test",
    planName: "Plus",
    billingCycle: "monthly",
    pricePaid: 20,
    currency: "USD",
  });

  const evalRes = await evaluateBudgetStatus();
  assert.equal(evalRes.strictZeroCostGuard, true);
  assert.equal(evalRes.exceeded, true);
  assert.ok(evalRes.warnings.length >= 1);

  const rec = await recommendRoute({ task: "coding", strategy: "best_quality" });
  assert.equal(rec.strictZeroCostApplied, true);
  assert.equal(rec.strategy, "free_first");
});

test("Zero Additional Cost mode allows paid subscriptions without flagging exceeded and excludes PAYG API", async () => {
  await updateSettings({
    budgetMode: {
      preset: "zero_additional_cost",
      monthlyCapUsd: 0,
      perProjectCaps: {},
      strictZeroCostGuard: false,
      zeroAdditionalCostGuard: true,
    },
  });

  await upsertSubscription({
    provider: "claude",
    accountId: "sub-1",
    accountLabel: "Claude Pro",
    planName: "Pro",
    billingCycle: "monthly",
    pricePaid: 20,
    currency: "USD",
  });

  const evalRes = await evaluateBudgetStatus();
  assert.equal(evalRes.zeroAdditionalCostGuard, true);
  assert.equal(evalRes.subscriptionSpendUsd, 20);
  assert.equal(evalRes.actualApiSpendUsd, 0);
  assert.equal(evalRes.exceeded, false);

  const rec = await recommendRoute({ task: "coding", strategy: "best_quality" });
  assert.equal(rec.zeroAdditionalCostApplied, true);
  assert.equal(rec.candidates.some((c) => c.channel === "payg_api"), false);
});
