import { copyFile } from "node:fs/promises";
import { ensureSharedSqliteDb, historyDbPath, runSqlite } from "@/lib/db/sqlite";
import { calculateEventCostSync } from "@/lib/pricing/calculator";
import { loadPricingCatalog } from "@/lib/pricing/catalog";
import { ensurePrivateFile } from "@/lib/security/fs";
import { queryTokenUsage, runUnifiedCollector } from "./index";

export interface BackfillResult {
  backupPath: string;
  before: {
    events: number;
    pricedEvents: number;
    unpricedEvents: number;
    eventCoveragePct: number;
    tokens: number;
    pricedTokens: number;
    tokenCoveragePct: number;
  };
  after: {
    events: number;
    pricedEvents: number;
    unpricedEvents: number;
    eventCoveragePct: number;
    tokens: number;
    pricedTokens: number;
    tokenCoveragePct: number;
    estimatedApiUsd: number;
  };
  eventsImportedDuringBackfill: number;
}

async function measureCoverage(nowMs: number) {
  const [events, catalog] = await Promise.all([
    queryTokenUsage({ days: 3650, nowMs }),
    loadPricingCatalog(),
  ]);
  let pricedEvents = 0;
  let unpricedEvents = 0;
  let tokens = 0;
  let pricedTokens = 0;
  let estimatedApiUsd = 0;

  for (const ev of events) {
    const res = calculateEventCostSync(
      ev,
      catalog.snapshot.entries,
      catalog.overrides,
    );
    const evTokens =
      ev.inputTokens +
      ev.cachedInputTokens +
      ev.cacheWriteTokens +
      ev.outputTokens;
    tokens += evTokens;
    estimatedApiUsd += res.costUsd;
    if (res.unpriced) {
      unpricedEvents += 1;
    } else {
      pricedEvents += 1;
      pricedTokens += evTokens;
    }
  }

  return {
    events: events.length,
    pricedEvents,
    unpricedEvents,
    eventCoveragePct:
      events.length > 0
        ? Number(((pricedEvents / events.length) * 100).toFixed(2))
        : 100,
    tokens,
    pricedTokens,
    tokenCoveragePct:
      tokens > 0 ? Number(((pricedTokens / tokens) * 100).toFixed(2)) : 100,
    estimatedApiUsd: Number(estimatedApiUsd.toFixed(2)),
  };
}

export async function runSafeBackfill(options: {
  full?: boolean;
  codexDir?: string;
  claudeDir?: string;
  opencodeDbPath?: string;
  antigravityDir?: string;
} = {}): Promise<BackfillResult> {
  const dbPath = await ensureSharedSqliteDb();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = `${historyDbPath()}.bak-${stamp}`;
  await copyFile(dbPath, backupPath);
  await ensurePrivateFile(backupPath);

  const nowMs = Date.now();
  const before = await measureCoverage(nowMs);

  if (options.full) {
    // Reset checkpoints only — NEVER delete existing token_usage_events rows
    await runSqlite(dbPath, "DELETE FROM collector_checkpoints;");
  }

  const collected = await runUnifiedCollector({
    codexDir: options.codexDir,
    claudeDir: options.claudeDir,
    opencodeDbPath: options.opencodeDbPath,
    antigravityDir: options.antigravityDir,
  });

  const after = await measureCoverage(nowMs);
  return {
    backupPath,
    before: {
      events: before.events,
      pricedEvents: before.pricedEvents,
      unpricedEvents: before.unpricedEvents,
      eventCoveragePct: before.eventCoveragePct,
      tokens: before.tokens,
      pricedTokens: before.pricedTokens,
      tokenCoveragePct: before.tokenCoveragePct,
    },
    after,
    eventsImportedDuringBackfill: collected.eventsImported,
  };
}
