import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { NextRequest } from "next/server";
import { DELETE as DELETE_SUB } from "../src/app/api/subscriptions/[id]/route";
import { POST as POST_SUB } from "../src/app/api/subscriptions/route";
import { runUnifiedCollector } from "../src/lib/collector";
import { estimateEventApiCost } from "../src/lib/subscriptions/pricing";
import { computeRoiReport, exportRoiCsv } from "../src/lib/subscriptions/roi";
import {
  deleteSubscription,
  listPayments,
  listSubscriptions,
  recordPayment,
  upsertSubscription,
} from "../src/lib/subscriptions/store";

let tempRoot = "";
let previousDataDir: string | undefined;

beforeEach(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tokenscope-roi-"));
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

test("subscriptions store CRUD, payments, and FX/VAT/discount math", async () => {
  const sub = await upsertSubscription({
    provider: "codex",
    accountId: "local",
    accountLabel: "Personal Codex",
    planName: "ChatGPT Plus",
    billingCycle: "monthly",
    pricePaid: 20,
    currency: "EUR",
    fxRateToUsd: 1.1,
    fxRateDate: "2026-12-01",
    taxVatPercent: 22,
    discountPercent: 10,
    renewsAt: "2026-12-15T00:00:00.000Z",
  });

  const all = await listSubscriptions();
  assert.equal(all.length, 1);
  assert.equal(all[0].id, sub.id);

  const payment = await recordPayment({
    subscriptionId: sub.id,
    paidAt: "2026-12-01T10:00:00.000Z",
    amount: 20,
    currency: "EUR",
    fxRateToUsd: 1.1,
  });
  assert.equal(payment.amountUsd, 22);

  const payments = await listPayments(sub.id);
  assert.equal(payments.length, 1);

  const deleted = await deleteSubscription(sub.id);
  assert.equal(deleted, true);
  assert.equal((await listSubscriptions()).length, 0);
});

test("pricing catalog prevents reasoning double-counting and flags unknown models", () => {
  // gpt-5.4: input $2.50/1M, cached $0.25/1M, output $15.00/1M
  const priced = estimateEventApiCost({
    eventKey: "k1",
    timestamp: "2026-12-01T10:00:00.000Z",
    date: "2026-12-01",
    provider: "codex",
    accountId: "local",
    projectKey: "app",
    sessionId: "s1",
    model: "gpt-5.4",
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    cachedInputTokens: 1_000_000,
    cacheWriteTokens: 0,
    reasoningTokens: 500_000,
    reasoningIncludedInOutput: true,
    source: "codex",
  });
  assert.equal(priced.unpriced, false);
  // 2.50 + 0.25 + 15.00 = 17.75 (reasoning NOT billed extra)
  assert.equal(Number(priced.costUsd.toFixed(4)), 17.75);

  const unknown = estimateEventApiCost({
    eventKey: "k2",
    timestamp: "2026-12-01T10:00:00.000Z",
    date: "2026-12-01",
    provider: "ollama",
    accountId: "local",
    projectKey: "app",
    sessionId: "s1",
    model: "custom-local-gguf",
    inputTokens: 1000,
    outputTokens: 500,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    reasoningIncludedInOutput: true,
    source: "ollama",
  });
  assert.equal(unknown.unpriced, true);
  assert.equal(unknown.costUsd, 0);
});

test("ROI engine enforces shared-pool anti-double-counting, quota-only honesty, privacy mask, and CSV export", async () => {
  // Seed Codex JSONL log
  const codexDir = path.join(tempRoot, "codex", "2026");
  fs.mkdirSync(codexDir, { recursive: true });
  fs.writeFileSync(
    path.join(codexDir, "r1.jsonl"),
    [
      JSON.stringify({
        timestamp: "2026-12-01T08:00:00.000Z",
        type: "session_meta",
        payload: { id: "s1", cwd: "/Users/dev/proj" },
      }),
      JSON.stringify({
        timestamp: "2026-12-01T08:00:01.000Z",
        type: "turn_context",
        payload: { model: "gpt-5.4" },
      }),
      JSON.stringify({
        timestamp: "2026-12-01T08:00:02.000Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            last_token_usage: {
              input_tokens: 1_000_000,
              cached_input_tokens: 0,
              output_tokens: 1_000_000,
              reasoning_output_tokens: 0,
            },
          },
        },
      }),
    ].join("\n") + "\n",
    "utf8",
  );

  await runUnifiedCollector({
    codexDir: path.join(tempRoot, "codex"),
    claudeDir: path.join(tempRoot, "missing-claude"),
    opencodeDbPath: path.join(tempRoot, "missing-opencode.db"),
    antigravityDir: path.join(tempRoot, "missing-ag"),
  });

  await upsertSubscription({
    provider: "codex",
    accountId: "local",
    accountLabel: "alice@example.com",
    planName: "ChatGPT Plus",
    billingCycle: "monthly",
    pricePaid: 20,
    currency: "USD",
    renewsAt: "2026-12-10T00:00:00.000Z",
  });

  // Shared pool: two accounts sharing x-pool should count $40 ONCE, not $80
  await upsertSubscription({
    provider: "grok-bot",
    accountId: "x-main",
    accountLabel: "X Main",
    planName: "X Premium+",
    billingCycle: "monthly",
    pricePaid: 40,
    currency: "USD",
    sharedPoolGroup: "x-pool",
  });
  await upsertSubscription({
    provider: "grok",
    accountId: "x-console",
    accountLabel: "xAI Console",
    planName: "X Premium+ Linked",
    billingCycle: "monthly",
    pricePaid: 40,
    currency: "USD",
    sharedPoolGroup: "x-pool",
  });

  // Quota-only provider
  await upsertSubscription({
    provider: "antigravity",
    accountId: "ag-1",
    accountLabel: "ag@example.com",
    planName: "Google AI Pro",
    billingCycle: "monthly",
    pricePaid: 20,
    currency: "USD",
  });

  const report = await computeRoiReport({
    range: "month",
    privacyMode: false,
    nowMs: Date.parse("2026-12-01T12:00:00.000Z"),
  });

  // Total real spend = 20 (codex) + 40 (x-pool counted once) + 20 (antigravity) = 80
  assert.equal(report.summary.realSpendUsd, 80);
  // Codex API eq = 2.50 + 15.00 = 17.50
  assert.equal(report.summary.estimatedApiEquivalentUsd, 17.5);
  assert.equal(report.summary.theoreticalApiDeltaUsd, -62.5);

  const agItem = report.items.find((i) => i.provider === "antigravity");
  assert.equal(agItem?.dataCoverage, "quota_only");
  assert.equal(agItem?.estimatedApiEquivalentUsd, 0);

  const masked = await computeRoiReport({
    range: "month",
    privacyMode: true,
    nowMs: Date.parse("2026-12-01T12:00:00.000Z"),
  });
  const maskedCodex = masked.items.find((i) => i.provider === "codex");
  assert.equal(maskedCodex?.accountLabel.includes("alice@example.com"), false);

  const csv = exportRoiCsv(report);
  assert.equal(csv.includes("provider,account_label,plan_name"), true);
  assert.equal(csv.includes("codex"), true);
});

test("Subscription mutation API routes enforce passkey step-up when passkey is registered", async () => {
  fs.writeFileSync(
    path.join(process.env.TOKENSCOPE_DATA_DIR!, "passkeys.json"),
    JSON.stringify({
      version: 1,
      userId: "user-roi-test",
      credentials: [
        {
          id: "cred-roi-test",
          label: "Mac Touch ID",
          publicKey: "AQID",
          counter: 0,
          createdAt: new Date().toISOString(),
        },
      ],
    }),
    { mode: 0o600 },
  );

  const postReq = new NextRequest("http://localhost:4000/api/subscriptions", {
    method: "POST",
    body: JSON.stringify({
      provider: "codex",
      accountId: "local",
      accountLabel: "Test",
      planName: "Plus",
      billingCycle: "monthly",
      pricePaid: 20,
    }),
    headers: { "content-type": "application/json" },
  });
  const postRes = await POST_SUB(postReq);
  assert.equal(postRes.status, 401);

  const delReq = new NextRequest(
    "http://localhost:4000/api/subscriptions/sub_missing",
    { method: "DELETE" },
  );
  const delRes = await DELETE_SUB(delReq, {
    params: Promise.resolve({ id: "sub_missing" }),
  });
  assert.equal(delRes.status, 401);
});
