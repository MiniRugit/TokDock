import { createHash } from "node:crypto";
import { join } from "node:path";
import { computeWindowPace } from "../src/lib/analytics/pacing";
import { runUnifiedCollector } from "../src/lib/collector";
import { computeNextPollIntervalSec } from "../src/lib/daemon/adaptive";
import { providerCache } from "../src/lib/providers/snapshot-cache";
import {
  dispatchQuotaEvents,
  NotificationCooldownTracker,
  type NotificationEventPayload,
} from "../src/lib/notifications/dispatcher";
import type { ProviderSnapshot } from "../src/lib/providers/types";
import { atomicWritePrivateFile, ensurePrivateDir, resolveDataDir } from "../src/lib/security/fs";
import { applyPrivacyMask } from "../src/lib/settings/privacy";
import { getSettings } from "../src/lib/settings/store";
import { fetchAllProviderStatuses } from "../src/lib/status/provider-status";
import { computeRoiReport } from "../src/lib/subscriptions/roi";

export interface DaemonStateSummary {
  updatedAt: string;
  nextPollSec: number;
  worstUsedPercent: number;
  connectedCount: number;
  degradedProviders: string[];
  snapshots: Array<{
    provider: string;
    accountLabel: string;
    status: string;
    plan?: string;
    worstUsedPercent?: number;
    resetsAt?: string;
    paceStage?: string;
  }>;
}

const cooldownTracker = new NotificationCooldownTracker();
let lastFingerprint = "";
let previousDepletedKeys = new Set<string>();

function fingerprintSnapshots(snapshots: ProviderSnapshot[]): string {
  const summary = snapshots.map((s) => ({
    p: s.provider,
    a: s.account.id,
    st: s.status,
    w: s.windows.map((w) => [w.id, w.usedPercent, w.remaining]),
  }));
  return createHash("sha256").update(JSON.stringify(summary)).digest("hex");
}

export async function runDaemonCycle(currentIntervalSec: number): Promise<number> {
  const settings = await getSettings();
  const [, statuses] = await Promise.all([
    providerCache.refresh(),
    fetchAllProviderStatuses(false).catch(() => []),
  ]);
  const snapshots = Object.values((await providerCache.read(false)).snapshots).flat();

  // Incrementally collect local metadata-only token logs for ROI tracking
  await runUnifiedCollector({
    vertexSnapshots: snapshots.filter((s) => s.provider === "vertexai"),
  }).catch(() => {});

  const nowIso = new Date().toISOString();
  const events: NotificationEventPayload[] = [];
  const nextDepletedKeys = new Set<string>();
  let highUsage = false;
  let worstUsedPercent = 0;

  for (const snap of snapshots) {
    if (snap.status !== "ok") continue;
    for (const w of snap.windows) {
      if (w.usedPercent === undefined) continue;
      if (w.usedPercent > worstUsedPercent) worstUsedPercent = w.usedPercent;
      if (w.usedPercent >= settings.notifications.thresholdPercent) {
        highUsage = true;
      }
      const key = `${snap.provider}:${snap.account.id}:${w.id}`;
      if (w.usedPercent >= 100) {
        nextDepletedKeys.add(key);
        if (settings.notifications.notifyOnDepletion) {
          events.push({
            event: "quota.depleted",
            timestamp: nowIso,
            provider: snap.provider,
            accountLabel: snap.account.label,
            windowId: w.id,
            usedPercent: w.usedPercent,
            resetsAt: w.resetsAt,
            message: `${snap.account.label} (${w.label}) reached 100% usage.`,
          });
        }
      } else {
        if (previousDepletedKeys.has(key) && settings.notifications.notifyOnRecovery) {
          events.push({
            event: "quota.recovered",
            timestamp: nowIso,
            provider: snap.provider,
            accountLabel: snap.account.label,
            windowId: w.id,
            usedPercent: w.usedPercent,
            resetsAt: w.resetsAt,
            message: `${snap.account.label} (${w.label}) quota recovered (${w.usedPercent}% used).`,
          });
        }
        if (w.usedPercent >= settings.notifications.thresholdPercent) {
          events.push({
            event: "quota.threshold",
            timestamp: nowIso,
            provider: snap.provider,
            accountLabel: snap.account.label,
            windowId: w.id,
            usedPercent: w.usedPercent,
            resetsAt: w.resetsAt,
            message: `${snap.account.label} (${w.label}) is at ${w.usedPercent}% usage.`,
          });
        }
      }
    }
  }
  previousDepletedKeys = nextDepletedKeys;

  const degradedProviders = statuses.filter((s) => s.degraded);
  if (settings.notifications.notifyOnOutage) {
    for (const out of degradedProviders) {
      events.push({
        event: "provider.outage",
        timestamp: nowIso,
        provider: out.provider,
        accountLabel: out.name,
        message: `${out.name} status: ${out.indicator} (${out.description})`,
      });
    }
  }

  if (settings.subscriptionAlerts.enabled) {
    const roi = await computeRoiReport({
      range: "month",
      privacyMode: settings.privacyMode,
    }).catch(() => null);
    if (roi) {
      for (const item of roi.items) {
        if (
          item.daysUntilRenewal !== undefined &&
          item.daysUntilRenewal >= 0 &&
          ((item.isTrial &&
            item.daysUntilRenewal <= settings.subscriptionAlerts.trialEndingDays) ||
            settings.subscriptionAlerts.renewalDays.includes(item.daysUntilRenewal))
        ) {
          events.push({
            event: "quota.threshold",
            timestamp: nowIso,
            provider: item.provider,
            accountLabel: item.accountLabel,
            windowId: item.isTrial ? "trial-ending" : "subscription-renewal",
            message: `${item.planName} (${item.accountLabel}) ${
              item.isTrial ? "trial ends" : "renews"
            } in ${item.daysUntilRenewal}d.`,
          });
        }
        if (
          item.dataCoverage === "full_tokens" &&
          item.realSpendUsd > 0 &&
          (item.estimatedApiEquivalentUsd / item.realSpendUsd) * 100 <
            settings.subscriptionAlerts.underutilizedThresholdPct
        ) {
          events.push({
            event: "quota.threshold",
            timestamp: nowIso,
            provider: item.provider,
            accountLabel: item.accountLabel,
            windowId: "subscription-underutilized",
            message: `${item.planName} (${item.accountLabel}) is below ${settings.subscriptionAlerts.underutilizedThresholdPct}% API utilization.`,
          });
        }
      }
      if (
        settings.subscriptionAlerts.monthlyBudgetUsd !== undefined &&
        settings.subscriptionAlerts.monthlyBudgetUsd > 0 &&
        roi.summary.realSpendUsd > settings.subscriptionAlerts.monthlyBudgetUsd
      ) {
        events.push({
          event: "quota.threshold",
          timestamp: nowIso,
          provider: roi.items[0]?.provider ?? "codex",
          accountLabel: "Monthly AI Budget",
          windowId: "monthly-budget-exceeded",
          message: settings.privacyMode
            ? "Monthly AI subscription budget exceeded."
            : `Monthly AI spend ($${roi.summary.realSpendUsd.toFixed(2)}) exceeded budget ($${settings.subscriptionAlerts.monthlyBudgetUsd.toFixed(2)}).`,
        });
      }
    }
  }

  await dispatchQuotaEvents(events, cooldownTracker);

  const fp = fingerprintSnapshots(snapshots);
  const changed = fp !== lastFingerprint;
  lastFingerprint = fp;

  const nextPollSec = settings.adaptiveRefresh.enabled
    ? computeNextPollIntervalSec({
        minIntervalSec: settings.adaptiveRefresh.minIntervalSec,
        maxIntervalSec: settings.adaptiveRefresh.maxIntervalSec,
        currentIntervalSec,
        changed,
        highUsage,
      })
    : settings.adaptiveRefresh.minIntervalSec;

  const connectedSnapshots = snapshots
    .filter((s) => s.status !== "not_connected")
    .map((s) => (settings.privacyMode ? applyPrivacyMask(s) : s));
  const stateSummary: DaemonStateSummary = {
    updatedAt: nowIso,
    nextPollSec,
    worstUsedPercent: Math.round(worstUsedPercent * 10) / 10,
    connectedCount: connectedSnapshots.filter((s) => s.status === "ok").length,
    degradedProviders: degradedProviders.map((d) => d.name),
    snapshots: connectedSnapshots.map((s) => {
      const pctWindows = s.windows.filter((w) => w.usedPercent !== undefined);
      const worstWin = pctWindows.sort(
        (a, b) => (b.usedPercent ?? 0) - (a.usedPercent ?? 0),
      )[0];
      const pace = worstWin ? computeWindowPace(worstWin) : undefined;
      return {
        provider: s.provider,
        accountLabel: s.account.label,
        status: s.status,
        plan: s.account.plan,
        worstUsedPercent: worstWin?.usedPercent,
        resetsAt: worstWin?.resetsAt,
        paceStage: pace?.stage,
      };
    }),
  };

  await ensurePrivateDir(resolveDataDir());
  await atomicWritePrivateFile(
    join(resolveDataDir(), "daemon-state.json"),
    `${JSON.stringify(stateSummary, null, 2)}\n`,
  );

  return nextPollSec;
}

async function main() {
  const once = process.argv.includes("--once");
  let intervalSec = 60;

  if (once) {
    const nextSec = await runDaemonCycle(intervalSec);
    console.log(`Daemon cycle completed. Next adaptive poll: ${nextSec}s`);
    return;
  }

  console.log("TokenScope background daemon started.");
  while (true) {
    try {
      intervalSec = await runDaemonCycle(intervalSec);
    } catch (error) {
      console.error(
        "Daemon cycle error:",
        error instanceof Error ? error.message : String(error),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, intervalSec * 1000));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
