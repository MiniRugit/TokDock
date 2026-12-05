#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { aggregateCostsByProjectAndModel } from "../src/lib/analytics/costs";
import { computeDailyBudget, computeWindowPace } from "../src/lib/analytics/pacing";
import {
  computeProjectAnalytics,
  exportPublicProjectMarkdown,
} from "../src/lib/analytics/projects";
import { evaluateBudgetStatus } from "../src/lib/budget/guard";
import { runSafeBackfill } from "../src/lib/collector/backfill";
import { findFreeModels, type FreeTaskCategory } from "../src/lib/free-finder/catalog";
import { queryHistory } from "../src/lib/history/store";
import { providerCache } from "../src/lib/providers/snapshot-cache";
import { recommendRoute, type RoutingStrategy } from "../src/lib/router/engine";
import { defaultProviderRegistry } from "../src/lib/providers/registry";
import type { ProviderId, ProviderSnapshot } from "../src/lib/providers/types";
import { applyPrivacyMask } from "../src/lib/settings/privacy";
import {
  exportSettingsSafe,
  getSettings,
  importSettingsSafe,
} from "../src/lib/settings/store";
import { fetchAllProviderStatuses } from "../src/lib/status/provider-status";
import {
  computeRoiReport,
  exportRoiCsv,
  type RoiRange,
} from "../src/lib/subscriptions/roi";
import { runDaemonCycle } from "./daemon";

function hasFlag(argv: string[], flag: string): boolean {
  return argv.includes(flag);
}

function flagValue(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1];
  return undefined;
}

async function fetchSnapshots(
  providerArg?: string,
  privacy = false,
): Promise<ProviderSnapshot[]> {
  const plugins = providerArg
    ? [defaultProviderRegistry.get(providerArg as ProviderId)].filter(
        (p): p is NonNullable<typeof p> => Boolean(p),
      )
    : defaultProviderRegistry.list();

  if (providerArg && plugins.length === 0) {
    throw new Error(`Unknown provider: ${providerArg}`);
  }

  const settled = await Promise.allSettled(
    plugins.map((p) => p.fetchSnapshots()),
  );
  const raw = settled.flatMap((res) =>
    res.status === "fulfilled" ? res.value : [],
  );
  return privacy ? raw.map(applyPrivacyMask) : raw;
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv.find((a) => !a.startsWith("-")) ?? "status";
  const json = hasFlag(argv, "--json");
  const settings = await getSettings();
  const privacy = hasFlag(argv, "--privacy") || settings.privacyMode;

  if (cmd === "status" || cmd === "quota") {
    const positional = argv.filter((a) => !a.startsWith("-"));
    const providerArg = positional[1];
    const snapshots = await fetchSnapshots(providerArg, privacy);
    const active = snapshots.filter((s) => s.status !== "not_connected");

    if (json) {
      console.log(JSON.stringify({ privacyMode: privacy, snapshots: active }, null, 2));
      return;
    }

    for (const s of active) {
      const summary = s.windows
        .map((w) =>
          w.usedPercent !== undefined
            ? `${w.label}: ${w.usedPercent}% used (${w.remainingPercent ?? Math.max(0, 100 - w.usedPercent)}% left)`
            : `${w.label}: ${w.used ?? w.remaining ?? "—"} ${w.unit ?? ""}`,
        )
        .join(" | ");
      console.log(`[${s.provider}] ${s.account.label} (${s.status}) — ${summary || s.message || "no windows"}`);
    }
    return;
  }

  if (cmd === "pace") {
    const snapshots = await fetchSnapshots(undefined, privacy);
    const rows = snapshots.flatMap((s) =>
      s.status !== "ok"
        ? []
        : s.windows.flatMap((w) => {
            const pace = computeWindowPace(w);
            const dailyBudget = computeDailyBudget(w);
            if (!pace && !dailyBudget) return [];
            return [{
              provider: s.provider,
              account: s.account.label,
              window: w.label,
              pace,
              dailyBudget,
            }];
          }),
    );

    if (json) {
      console.log(JSON.stringify({ pacing: rows }, null, 2));
      return;
    }

    for (const r of rows) {
      console.log(
        `[${r.provider}] ${r.account} · ${r.window}: stage=${r.pace?.stage ?? "n/a"}, dailyBudget=${r.dailyBudget?.dailyPercentBudget ?? r.dailyBudget?.dailyUnitBudget ?? "n/a"}`,
      );
    }
    return;
  }

  if (cmd === "costs") {
    const snapshots = await fetchSnapshots(undefined, privacy);
    const costs = await aggregateCostsByProjectAndModel(snapshots);
    console.log(JSON.stringify(costs, null, 2));
    return;
  }

  if (cmd === "outages") {
    const statuses = await fetchAllProviderStatuses(hasFlag(argv, "--refresh"));
    if (json) {
      console.log(JSON.stringify({ statuses }, null, 2));
      return;
    }
    for (const st of statuses) {
      console.log(`${st.name}: ${st.indicator} (${st.description})`);
    }
    return;
  }

  if (cmd === "history") {
    const days = Number(flagValue(argv, "--days") ?? "7");
    const points = await queryHistory({ days: Number.isFinite(days) ? days : 7 });
    console.log(JSON.stringify({ count: points.length, points }, null, 2));
    return;
  }

  if (cmd === "export") {
    const exported = await exportSettingsSafe();
    console.log(JSON.stringify(exported, null, 2));
    return;
  }

  if (cmd === "import") {
    const positional = argv.filter((a) => !a.startsWith("-"));
    const file = positional[1];
    if (!file) {
      throw new Error("Usage: cli.ts import <settings.json>");
    }
    const raw = await readFile(file, "utf8");
    const updated = await importSettingsSafe(JSON.parse(raw));
    console.log(JSON.stringify({ ok: true, settings: updated }, null, 2));
    return;
  }

  if (cmd === "daemon") {
    const nextSec = await runDaemonCycle(settings.adaptiveRefresh.minIntervalSec);
    console.log(JSON.stringify({ ok: true, nextPollSec: nextSec }));
    return;
  }

  if (cmd === "backfill") {
    const full = hasFlag(argv, "--full");
    const res = await runSafeBackfill({ full });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "budget") {
    const status = await evaluateBudgetStatus();
    if (json) {
      console.log(JSON.stringify(status, null, 2));
      return;
    }
    console.log(
      `Budget (${status.preset}): spend=$${status.realSpendUsd.toFixed(2)} / cap=$${status.monthlyCapUsd.toFixed(2)} strictZero=${status.strictZeroCostGuard} exceeded=${status.exceeded}`,
    );
    return;
  }

  if (cmd === "projects") {
    const days = Number(flagValue(argv, "--days") ?? "30");
    const sanitizedPublic = hasFlag(argv, "--public") || privacy;
    const md = hasFlag(argv, "--markdown");
    const report = await computeProjectAnalytics({
      days: Number.isFinite(days) ? days : 30,
      sanitizedPublic,
    });
    if (md) {
      console.log(exportPublicProjectMarkdown(report));
      return;
    }
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (cmd === "route") {
    const task = (flagValue(argv, "--task") ?? "coding") as FreeTaskCategory;
    const strategy = (flagValue(argv, "--strategy") ?? "balanced") as RoutingStrategy;
    const strictZeroCost = hasFlag(argv, "--zero-cost");
    await providerCache.refresh();
    const rec = await recommendRoute({ task, strategy, strictZeroCost });
    if (json) {
      console.log(JSON.stringify(rec, null, 2));
      return;
    }
    console.log(
      `Primary: ${rec.primary.target} (${rec.primary.provider}) [${rec.primary.channel}] - ${rec.primary.rationale}`,
    );
    return;
  }

  if (cmd === "free") {
    const task = flagValue(argv, "--task") as FreeTaskCategory | undefined;
    const localOnly = hasFlag(argv, "--local");
    const commercialOnly = hasFlag(argv, "--commercial");
    const models = findFreeModels({ task, localOnly, commercialOnly });
    if (json) {
      console.log(JSON.stringify({ count: models.length, models }, null, 2));
      return;
    }
    for (const m of models) {
      console.log(
        `${m.provider} | ${m.modelSlug} | ctx=${Math.round(m.capabilities.contextWindow / 1000)}k | ${m.rateLimits.notes}`,
      );
    }
    return;
  }

  if (cmd === "roi") {
    const range = (flagValue(argv, "--range") ?? "month") as RoiRange;
    const csv = hasFlag(argv, "--csv");
    const report = await computeRoiReport({ range, privacyMode: privacy });
    if (csv) {
      console.log(exportRoiCsv(report));
      return;
    }
    if (json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(
      `ROI (${report.range}): realSpend=${privacy ? "***" : `$${report.summary.realSpendUsd.toFixed(2)}`} estApiEq=${privacy ? "***" : `$${report.summary.estimatedApiEquivalentUsd.toFixed(2)}`} theoreticalDelta=${privacy ? "***" : `$${report.summary.theoreticalApiDeltaUsd.toFixed(2)}`} subs=${report.summary.activeSubscriptions}`,
    );
    return;
  }

  console.error(
    "Usage: tokenscope <status|quota|pace|costs|outages|history|roi|export|import|daemon> [--json] [--csv] [--privacy]",
  );
  process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
