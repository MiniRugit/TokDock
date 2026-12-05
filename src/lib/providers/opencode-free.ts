import { readOpenCodeFreeUsage } from "./opencode/free-db";
import {
  clampPercent,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";

const ACCOUNT = {
  id: "opencode-free-local",
  label: "OpenCode Zen Free",
  plan: "Free",
};

export async function fetchOpenCodeFreeSnapshot(): Promise<ProviderSnapshot> {
  const fetchedAt = new Date().toISOString();

  try {
    const snapshot = await readOpenCodeFreeUsage();
    const { free, source } = snapshot.report;
    const { diagnostics } = snapshot;
    const windows: UsageWindow[] = [
      {
        id: "free-observed",
        label: "Free requests observed",
        kind: "daily",
        used: free.usedObserved,
        unit: "requests",
        quality: "measured",
        confidence: "high",
        source: "opencode.db",
        resetsAt: free.window.resetsAt,
        note: "Local step-finish count for today (UTC). This is a lower bound for the IP-scoped server counter.",
      },
      {
        id: "free-estimated-remaining",
        label: "Free remaining (estimated)",
        kind: "daily",
        used: free.usedObserved,
        limit: free.effectiveDailyLimitEstimate,
        remaining: free.remainingEstimate,
        remainingPercent: free.remainingPercent,
        usedPercent: clampPercent(100 - free.remainingPercent),
        unit: "requests",
        quality: "estimated",
        confidence: "medium",
        range: free.remainingRange,
        source: "zen-fut estimator",
        resetsAt: free.window.resetsAt,
        note: `Baseline ${free.baselineDailyLimit}/day; ${free.effectiveDailyLimitRange.min}-${free.effectiveDailyLimitRange.max} possible while the new-IP bonus applies.`,
      },
    ];

    return {
      provider: "opencode",
      account: ACCOUNT,
      fetchedAt,
      status: "ok",
      windows,
      raw: {
        source: "opencode.db",
        db_path: snapshot.dbPath,
        used_observed: free.usedObserved,
        baseline_daily_limit: free.baselineDailyLimit,
        effective_daily_limit_estimate: free.effectiveDailyLimitEstimate,
        effective_daily_limit_min: free.effectiveDailyLimitRange.min,
        effective_daily_limit_max: free.effectiveDailyLimitRange.max,
        remaining_estimate: free.remainingEstimate,
        remaining_min: free.remainingRange.min,
        remaining_max: free.remainingRange.max,
        remaining_percent: free.remainingPercent,
        quota_status: free.status,
        ip_state: free.ipState,
        coverage: source.coverage,
        observations: source.observations,
        counted_observations: source.countedObservations,
        limit_events: source.limitEvents,
        resets_at: free.window.resetsAt,
        rate_per_hour: free.rate.observedRequestsPerHour,
        projected_used_at_reset: free.projection.projectedUsedAtReset,
        projected_remaining_at_reset: free.projection.projectedRemainingAtReset,
        estimated_exhaustion_at: free.projection.estimatedExhaustionAt,
        step_finish_rows: diagnostics.stepFinishRows,
        ignored_rows: diagnostics.ignoredRows,
        lower_bound: diagnostics.lowerBound,
        note: diagnostics.note,
      },
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to read the OpenCode database";
    const missing =
      /not found|ENOENT|unable to open database|no such file|does not exist/i.test(
        message,
      );

    return {
      provider: "opencode",
      account: ACCOUNT,
      fetchedAt,
      status: missing ? "not_connected" : "error",
      message: missing
        ? "OpenCode database not found. Run OpenCode once to create it."
        : message,
      windows: [],
      raw: {
        source: "opencode.db",
        db_path: process.env.OPENCODE_DB_PATH ?? null,
        lower_bound: true,
      },
    };
  }
}
