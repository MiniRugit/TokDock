import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { calculateEventCostSync } from "../src/lib/pricing/calculator";
import {
  getBundledBaselineEntries,
  loadPricingCatalog,
  resetPricingCatalogCache,
  saveUserPricingOverride,
} from "../src/lib/pricing/catalog";
import { resolveModelId } from "../src/lib/pricing/resolver";

let tempRoot = "";
let previousDataDir: string | undefined;

beforeEach(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tokenscope-pricing-v2-"));
  previousDataDir = process.env.TOKENSCOPE_DATA_DIR;
  process.env.TOKENSCOPE_DATA_DIR = path.join(tempRoot, "data");
  fs.mkdirSync(process.env.TOKENSCOPE_DATA_DIR, { recursive: true });
  resetPricingCatalogCache();
});

afterEach(() => {
  resetPricingCatalogCache();
  if (previousDataDir === undefined) {
    delete process.env.TOKENSCOPE_DATA_DIR;
  } else {
    process.env.TOKENSCOPE_DATA_DIR = previousDataDir;
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test("Model ID Resolver handles exact, prefixes, dates, reasoning variants, and rejects opaque routers", () => {
  const entries = getBundledBaselineEntries();

  const exact = resolveModelId("gpt-6.2-sol", entries);
  assert.equal(exact.reliability, "official_exact");
  assert.equal(exact.matchedKey, "gpt-6.2-sol");

  const prefixed = resolveModelId("azure/us.gpt-6.1-sol-2026-09-29", entries);
  assert.equal(prefixed.reliability, "verified_alias");
  assert.equal(prefixed.matchedKey, "gpt-6.1-sol");
  assert.equal(prefixed.originalModelId, "azure/us.gpt-6.1-sol-2026-09-29");

  const effort = resolveModelId("claude-sonnet-5-5-low", entries);
  assert.equal(effort.reliability, "documented_estimate");
  assert.equal(effort.matchedKey, "claude-sonnet-5-5");

  // Dynamic router must NEVER be guessed
  const router = resolveModelId("codex-auto-review", entries);
  assert.equal(router.reliability, "unknown");
  assert.equal(router.entry, undefined);

  // Ambiguous model must NEVER match a different model family
  const ambiguous = resolveModelId("gpt-99-imaginary", entries);
  assert.equal(ambiguous.reliability, "unknown");
});

test("Cost Calculator distinguishes $0 free models from unknown models and avoids reasoning double-counting", () => {
  const entries = getBundledBaselineEntries();

  const freeRes = calculateEventCostSync(
    {
      eventKey: "e-free",
      timestamp: "2026-12-01T10:00:00.000Z",
      date: "2026-12-01",
      provider: "opencode",
      accountId: "local",
      projectKey: "app",
      sessionId: "s1",
      model: "nvidia/nemotron-3-ultra-550b-a55b:free",
      inputTokens: 100_000,
      outputTokens: 10_000,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      reasoningIncludedInOutput: true,
      source: "opencode",
    },
    entries,
  );
  assert.equal(freeRes.isFree, true);
  assert.equal(freeRes.unpriced, false);
  assert.equal(freeRes.costUsd, 0);

  const unknownRes = calculateEventCostSync(
    {
      eventKey: "e-unk",
      timestamp: "2026-12-01T10:00:00.000Z",
      date: "2026-12-01",
      provider: "codex",
      accountId: "local",
      projectKey: "app",
      sessionId: "s1",
      model: "codex-auto-review",
      inputTokens: 100_000,
      outputTokens: 10_000,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      reasoningIncludedInOutput: true,
      source: "codex",
    },
    entries,
  );
  assert.equal(unknownRes.isFree, false);
  assert.equal(unknownRes.unpriced, true);
  assert.equal(unknownRes.classification, "unknown");

  // gpt-6.2-sol: in=$2/1M, cacheR=$0.10/1M, out=$10/1M; reasoning included in output
  const paidRes = calculateEventCostSync(
    {
      eventKey: "e-paid",
      timestamp: "2026-12-01T10:00:00.000Z",
      date: "2026-12-01",
      provider: "codex",
      accountId: "local",
      projectKey: "app",
      sessionId: "s1",
      model: "gpt-6.2-sol",
      inputTokens: 1_000_000,
      cachedInputTokens: 1_000_000,
      cacheWriteTokens: 0,
      outputTokens: 1_000_000,
      reasoningTokens: 500_000,
      reasoningIncludedInOutput: true,
      source: "codex",
    },
    entries,
  );
  assert.equal(paidRes.unpriced, false);
  assert.equal(paidRes.classification, "estimated_api_equivalent");
  assert.equal(Number(paidRes.costUsd.toFixed(4)), 12.1);
});

test("Corrupt snapshot falls back safely to bundled baseline and user override takes precedence", async () => {
  const snapDir = path.join(process.env.TOKENSCOPE_DATA_DIR!, "pricing-snapshots");
  fs.mkdirSync(snapDir, { recursive: true });
  fs.writeFileSync(path.join(snapDir, "latest.json"), "{corrupt json", "utf8");

  const catalog = await loadPricingCatalog();
  assert.equal(catalog.offlineFallback, true);
  assert.ok(catalog.snapshot.entries["gpt-6.2-sol"]);

  await saveUserPricingOverride({
    modelKey: "codex-auto-review",
    inputPerMillionUsd: 1.5,
    outputPerMillionUsd: 6.0,
  });
  const after = await loadPricingCatalog();
  const resolved = resolveModelId(
    "codex-auto-review",
    after.snapshot.entries,
    after.overrides,
  );
  assert.equal(resolved.reliability, "user_override");
  assert.equal(resolved.entry?.inputPerMillionUsd, 1.5);
});
