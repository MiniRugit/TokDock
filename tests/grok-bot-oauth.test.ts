import assert from "node:assert/strict";
import test from "node:test";
import { needsGrokBotTokenRefresh } from "../src/lib/auth/grok-bot-oauth";
import {
  deduplicateGrokBotSnapshots,
  normalizeGrokBotStatus,
} from "../src/lib/providers/grok-bot";
import { createCursorChecksum } from "../src/lib/providers/grok-bot-api";

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

test("createCursorChecksum generates base64url prefix + machineId", () => {
  const cs = createCursorChecksum("machine-123", 1_700_000_000_000);
  assert.ok(cs.endsWith("machine-123"));
  assert.ok(cs.length > "machine-123".length);
});

test("needsGrokBotTokenRefresh detects tokens expiring within 5 minutes", () => {
  const nowSec = 1_700_000_000;
  const freshToken = makeJwt({ exp: nowSec + 600 });
  const expiringToken = makeJwt({ exp: nowSec + 120 });

  assert.equal(needsGrokBotTokenRefresh(freshToken, undefined, nowSec * 1000), false);
  assert.equal(needsGrokBotTokenRefresh(expiringToken, undefined, nowSec * 1000), true);
  assert.equal(needsGrokBotTokenRefresh("opaque", nowSec + 60, nowSec * 1000), true);
});

test("normalizeGrokBotStatus parses GetSandUsageStatus and GetCurrentPeriodUsage", () => {
  const snapshot = normalizeGrokBotStatus(
    {
      usagePercent: 42.5,
      nextResetTimestampUtc: "2026-12-07T00:00:00Z",
      grokPlanLabel: "SuperGrok",
      hasAvailableUsage: true,
      hasNonZeroIncludedLimit: true,
      onDemandSettings: { enabled: true },
    },
    {
      accountKey: "grok-bot-oauth-1",
      label: "dev@example.com",
      email: "dev@example.com",
      credentialSource: "oauth-pkce",
    },
    {
      billingCycleEnd: "2026-12-31T23:59:59Z",
      spendLimitUsage: {
        individualUsed: 1250,
        individualLimit: 5000,
      },
    },
  );

  assert.equal(snapshot.status, "ok");
  assert.equal(snapshot.account.plan, "SuperGrok");
  assert.equal(snapshot.windows.length, 2);
  assert.equal(snapshot.windows[0].id, "included-usage");
  assert.equal(snapshot.windows[0].usedPercent, 42.5);
  assert.equal(snapshot.windows[1].id, "on-demand-spend");
  assert.equal(snapshot.windows[1].used, 12.5);
  assert.equal(snapshot.windows[1].limit, 50);
  assert.equal(snapshot.windows[1].usedPercent, 25);
});

test("deduplicateGrokBotSnapshots hides expired local session only when identity matches active OAuth", () => {
  const oauthOk = normalizeGrokBotStatus(
    { usagePercent: 10, hasAvailableUsage: true, hasNonZeroIncludedLimit: true },
    {
      accountKey: "grok-bot-oauth-1",
      label: "Grok Bot",
      email: "same@example.com",
      credentialSource: "oauth-pkce",
    },
  );
  const expiredSame = {
    ...oauthOk,
    account: { id: "grok-bot-local-1", label: "same@example.com", email: "same@example.com" },
    status: "auth_expired" as const,
    windows: [],
  };
  const expiredDifferent = {
    ...oauthOk,
    account: { id: "grok-bot-local-2", label: "other@example.com", email: "other@example.com" },
    status: "auth_expired" as const,
    windows: [],
  };

  const result = deduplicateGrokBotSnapshots([
    { credentialSource: "oauth-pkce", email: "same@example.com", subject: "sub-1", snapshot: oauthOk },
    { credentialSource: "cursor-local", email: "same@example.com", subject: "sub-1", snapshot: expiredSame },
    { credentialSource: "cursor-local", email: "other@example.com", subject: "sub-2", snapshot: expiredDifferent },
  ]);

  assert.equal(result.length, 2);
  assert.equal(result[0].account.id, "grok-bot-oauth-1");
  assert.equal(result[1].account.id, "grok-bot-local-2");
});
