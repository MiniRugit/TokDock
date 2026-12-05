import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resetMasterKeyCache } from "../src/lib/keys/crypto";
import type { ProviderSnapshot } from "../src/lib/providers/types";
import { applyPrivacyMask, maskEmail } from "../src/lib/settings/privacy";
import {
  exportSettingsSafe,
  importSettingsSafe,
  setWebhookSecret,
  updateSettings,
} from "../src/lib/settings/store";
import { parseStatuspagePayload } from "../src/lib/status/provider-status";

test("settings export strips webhook secrets and import validates strict schema", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "tokenscope-settings-test-"));
  const prevDir = process.env.TOKENSCOPE_DATA_DIR;
  const prevKey = process.env.TOKENSCOPE_MASTER_KEY;
  process.env.TOKENSCOPE_DATA_DIR = tempDir;
  process.env.TOKENSCOPE_MASTER_KEY = randomBytes(32).toString("base64");
  resetMasterKeyCache();

  try {
    await setWebhookSecret("wh-1", "super-secret-signing-token");
    await updateSettings({
      privacyMode: true,
      historyRetentionDays: 90,
      webhooks: [
        {
          id: "wh-1",
          label: "Quota webhook",
          url: "https://webhooks.example.com/hook",
          enabled: true,
          events: ["quota.threshold", "quota.depleted"],
          hasSecret: true,
        },
      ],
    });

    const exported = await exportSettingsSafe();
    const serialized = JSON.stringify(exported);
    assert.equal(serialized.includes("super-secret-signing-token"), false);
    assert.equal(exported.webhooks[0].hasSecret, false);
    assert.equal(exported.historyRetentionDays, 90);

    const imported = await importSettingsSafe({
      ...exported,
      privacyMode: false,
      historyRetentionDays: 45,
    });
    assert.equal(imported.privacyMode, false);
    assert.equal(imported.historyRetentionDays, 45);
    // Existing encrypted webhook secret metadata is preserved on re-import
    assert.equal(imported.webhooks[0].hasSecret, true);
  } finally {
    resetMasterKeyCache();
    if (prevDir === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = prevDir;
    if (prevKey === undefined) delete process.env.TOKENSCOPE_MASTER_KEY;
    else process.env.TOKENSCOPE_MASTER_KEY = prevKey;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("applyPrivacyMask masks emails, vertex project labels, and USD figures", () => {
  assert.equal(maskEmail("alice.smith@example.com"), "al***@e***.com");

  const snap: ProviderSnapshot = {
    provider: "vertexai",
    category: "api_quota",
    account: {
      id: "vertex-123",
      label: "Demo AI (demo-project-123)",
      email: "alice@example.com",
    },
    fetchedAt: "2026-12-01T12:00:00Z",
    status: "ok",
    windows: [
      { id: "spend", label: "Spend", kind: "monthly", used: 12.34, unit: "usd" },
      { id: "pct", label: "5h", kind: "session_5h", usedPercent: 40, unit: "percent" },
    ],
    raw: {},
  };

  const masked = applyPrivacyMask(snap);
  assert.equal(masked.account.email, "al***@e***.com");
  assert.equal(masked.account.label, "GCP Project (masked)");
  assert.equal(masked.windows[0].used, undefined);
  assert.equal(masked.windows[1].usedPercent, 40);
});

test("parseStatuspagePayload parses operational and degraded statuses", () => {
  const ok = parseStatuspagePayload("codex", "OpenAI / Codex", "https://status.openai.com", {
    page: { updated_at: "2026-12-01T12:00:00Z" },
    status: { indicator: "none", description: "All Systems Operational" },
  });
  assert.equal(ok.degraded, false);
  assert.equal(ok.indicator, "none");

  const outage = parseStatuspagePayload("claude", "Anthropic / Claude", "https://status.claude.com", {
    status: { indicator: "major", description: "Partial API Outage" },
  });
  assert.equal(outage.degraded, true);
  assert.equal(outage.indicator, "major");
});
