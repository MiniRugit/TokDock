import assert from "node:assert/strict";
import test from "node:test";
import { parseAnthropicAdminReports } from "../src/lib/providers/anthropic-api";
import { parseLanguageServerStatus } from "../src/lib/providers/antigravity";
import { parseApinexWindows } from "../src/lib/providers/apinex";
import { parseCopilotQuotaWindows } from "../src/lib/providers/copilot";
import { parseDeepSeekBalanceWindows } from "../src/lib/providers/deepseek";
import { parseGeminiQuotaBuckets } from "../src/lib/providers/gemini";
import { parseGroqModelsResponse } from "../src/lib/providers/groq";
import { parseMoonshotBalanceWindows } from "../src/lib/providers/moonshot";
import { parseOpenAICostsAndUsage } from "../src/lib/providers/openai-api";
import { parseOpenCodeGoWindows } from "../src/lib/providers/opencode-go";
import { parseVertexQuotaSeries } from "../src/lib/providers/vertexai";
import { parseWindsurfStateRows } from "../src/lib/providers/windsurf";
import { parseXaiBalanceWindows } from "../src/lib/providers/xai-grok";

test("parses DeepSeek balance infos", () => {
  const windows = parseDeepSeekBalanceWindows({
    is_available: true,
    balance_infos: [
      {
        currency: "USD",
        total_balance: "12.50",
        granted_balance: "2.50",
        topped_up_balance: "10.00",
      },
    ],
  });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].remaining, 12.5);
  assert.equal(windows[0].unit, "usd");
  assert.ok(windows[0].note?.includes("Granted: 2.5 USD"));
});

test("parses APInex balance and models", () => {
  const windows = parseApinexWindows(
    {
      balance_usd: 52.18,
      reserved_usd: 0.001,
      rpm: 30,
      rpm_plan: "plan30",
      api_key: { spent_usd: 0.5 },
    },
    { data: [{ id: "gpt-4o" }, { id: "claude-sonnet" }] },
  );
  assert.equal(windows.length, 2);
  assert.equal(windows[0].remaining, 52.18);
  assert.equal(windows[0].used, 0.5);
  assert.equal(windows[1].used, 2);
});

test("parses Groq rate-limit headers and active models", () => {
  const headers = new Headers({
    "x-ratelimit-limit-requests": "14400",
    "x-ratelimit-remaining-requests": "14300",
    "x-ratelimit-reset-requests": "10s",
    "x-ratelimit-limit-tokens": "6000",
    "x-ratelimit-remaining-tokens": "4500",
  });
  const windows = parseGroqModelsResponse(
    { data: [{ id: "llama-3.3-70b-versatile", active: true }] },
    headers,
  );
  assert.equal(windows.length, 3);
  assert.equal(windows[0].id, "rpd");
  assert.equal(windows[0].used, 100);
  assert.equal(windows[1].id, "tpm");
  assert.equal(windows[1].used, 1500);
  assert.equal(windows[2].used, 1);
});

test("parses Gemini CLI retrieveUserQuota including remainingFraction=1", () => {
  const windows = parseGeminiQuotaBuckets({
    buckets: [
      {
        modelId: "gemini-2.5-pro",
        tokenType: "REQUESTS",
        remainingFraction: 1,
        resetTime: "2026-12-02T00:00:00Z",
      },
      {
        modelId: "gemini-2.5-flash",
        tokenType: "REQUESTS",
        remainingFraction: 0.25,
      },
    ],
  });
  assert.equal(windows.length, 2);
  assert.equal(windows[0].usedPercent, 0);
  assert.equal(windows[0].remainingPercent, 100);
  assert.equal(windows[1].usedPercent, 75);
});

test("parses OpenCode Go 5h, weekly, and monthly windows", () => {
  const windows = parseOpenCodeGoWindows({
    usage: {
      rolling: { percent: 12.34, resetsAt: "2026-12-01T16:00:00Z", status: "ok" },
      weekly: { percent: 40 },
      monthly: { percent: 5 },
    },
  });
  assert.equal(windows.length, 3);
  assert.equal(windows[0].kind, "session_5h");
  assert.equal(windows[0].usedPercent, 12.3);
  assert.equal(windows[1].kind, "weekly");
  assert.equal(windows[2].kind, "monthly");
});

test("parses GitHub Copilot quota snapshots", () => {
  const windows = parseCopilotQuotaWindows({
    copilot_plan: "individual",
    quota_reset_date_utc: "2027-01-01T00:00:00Z",
    quota_snapshots: {
      chat: { unlimited: true },
      premium_interactions: {
        entitlement: 300,
        remaining: 240,
        percent_remaining: 80,
      },
    },
  });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].used, 60);
  assert.equal(windows[0].usedPercent, 20);
});

test("parses Moonshot, OpenAI Admin, Anthropic Admin, xAI, Vertex AI, and Windsurf", () => {
  const moonshot = parseMoonshotBalanceWindows({
    data: { available_balance: 9.5, cash_balance: 8.5, voucher_balance: 1.0 },
  });
  assert.equal(moonshot[0].remaining, 9.5);

  const openai = parseOpenAICostsAndUsage(
    { data: [{ results: [{ amount: { value: 4.25 } }] }] },
    { data: [{ results: [{ input_tokens: 1000, output_tokens: 500, num_model_requests: 3 }] }] },
  );
  assert.equal(openai[0].used, 4.25);
  assert.equal(openai[1].used, 1500);

  const anthropic = parseAnthropicAdminReports(
    { data: [{ results: [{ amount: "3.75" }] }] },
    { data: [{ results: [{ uncached_input_tokens: 200, output_tokens: 100 }] }] },
  );
  assert.equal(anthropic[0].used, 3.75);
  assert.equal(anthropic[1].used, 300);

  const xai = parseXaiBalanceWindows({ remainingBalance: { val: "25.00" } });
  assert.equal(xai[0].remaining, 25);

  const vertex = parseVertexQuotaSeries(
    {
      timeSeries: [
        {
          metric: { labels: { quota_metric: "aiplatform.googleapis.com/online_prediction_requests" } },
          resource: { labels: { location: "us-central1" } },
          points: [{ value: { int64Value: "15" } }],
        },
      ],
    },
    {
      timeSeries: [
        {
          metric: { labels: { quota_metric: "aiplatform.googleapis.com/online_prediction_requests" } },
          resource: { labels: { location: "us-central1" } },
          points: [{ value: { int64Value: "60" } }],
        },
      ],
    },
  );
  assert.equal(vertex[0].usedPercent, 25);

  const windsurf = parseWindsurfStateRows([
    {
      key: "windsurf.userStatus",
      value: JSON.stringify({
        email: "dev@example.com",
        planName: "Pro",
        usedPromptCredits: 50,
        availablePromptCredits: 500,
      }),
    },
  ]);
  assert.equal(windsurf.plan, "Pro");
  assert.equal(windsurf.windows[0].usedPercent, 10);

  const copilotLimited = parseCopilotQuotaWindows({
    copilot_plan: "free",
    limited_user_reset_date: "2027-01-01T00:00:00Z",
    limited_user_quotas: { chat: 40 },
    monthly_quotas: { chat: 50 },
  });
  assert.equal(copilotLimited.length, 1);
  assert.equal(copilotLimited[0].used, 10);
  assert.equal(copilotLimited[0].usedPercent, 20);

  const agDesktop = parseLanguageServerStatus({
    userStatus: {
      email: "user@example.com",
      planStatus: { planInfo: { planName: "Pro" } },
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            label: "Gemini 2.5 Pro",
            quotaInfo: { remainingFraction: 0.75, resetTime: "2026-12-01T18:00:00Z" },
          },
        ],
      },
    },
  });
  assert.equal(agDesktop?.status, "ok");
  assert.equal(agDesktop?.windows[0].usedPercent, 25);
});
