import type { UsageWindow } from "@/lib/providers/types";

export type PaceStage =
  | "on_track"
  | "slightly_ahead"
  | "ahead"
  | "far_ahead"
  | "slightly_behind"
  | "behind"
  | "far_behind";

export interface UsagePaceResult {
  stage: PaceStage;
  deltaPercent: number;
  expectedUsedPercent: number;
  actualUsedPercent: number;
  etaSeconds?: number;
  exhaustsAt?: string;
  willLastToReset: boolean;
  speedMultiplierToReset?: number;
}

export interface DailyBudgetRecommendation {
  dailyPercentBudget?: number;
  dailyUnitBudget?: number;
  unit?: UsageWindow["unit"];
  remainingDays: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function stageForDelta(delta: number): PaceStage {
  const absDelta = Math.abs(delta);
  if (absDelta <= 2) return "on_track";
  if (absDelta <= 6) return delta >= 0 ? "slightly_ahead" : "slightly_behind";
  if (absDelta <= 12) return delta >= 0 ? "ahead" : "behind";
  return delta >= 0 ? "far_ahead" : "far_behind";
}

function defaultWindowSeconds(window: UsageWindow): number | undefined {
  if (window.limitWindowSeconds && window.limitWindowSeconds > 0) {
    return window.limitWindowSeconds;
  }
  if (window.kind === "session_5h") return 5 * 3600;
  if (window.kind === "daily") return 24 * 3600;
  if (window.kind === "weekly") return 7 * 24 * 3600;
  if (window.kind === "monthly") return 30 * 24 * 3600;
  return undefined;
}

export function computeWindowPace(
  window: UsageWindow,
  nowMs = Date.now(),
): UsagePaceResult | undefined {
  if (window.usedPercent === undefined || !window.resetsAt) {
    return undefined;
  }

  const resetsMs = Date.parse(window.resetsAt);
  const durationSec = defaultWindowSeconds(window);
  if (!Number.isFinite(resetsMs) || !durationSec || durationSec <= 0) {
    return undefined;
  }

  const timeUntilResetSec = (resetsMs - nowMs) / 1000;
  if (timeUntilResetSec <= 0 || timeUntilResetSec > durationSec) {
    return undefined;
  }

  const elapsedSec = clamp(durationSec - timeUntilResetSec, 0, durationSec);
  const expectedUsedPercent = clamp((elapsedSec / durationSec) * 100, 0, 100);
  const actualUsedPercent = clamp(window.usedPercent, 0, 100);
  if (elapsedSec === 0 && actualUsedPercent > 0) {
    return undefined;
  }

  const deltaPercent = Math.round((actualUsedPercent - expectedUsedPercent) * 10) / 10;
  const stage = stageForDelta(deltaPercent);

  const projectedRemainingUsage =
    elapsedSec > 0 ? (actualUsedPercent * timeUntilResetSec) / elapsedSec : 0;
  const remainingCapacity = 100 - actualUsedPercent;
  const speedMultiplierToReset =
    remainingCapacity > 0 && projectedRemainingUsage > 0
      ? Math.round((remainingCapacity / projectedRemainingUsage) * 100) / 100
      : undefined;

  let etaSeconds: number | undefined;
  let exhaustsAt: string | undefined;
  let willLastToReset = false;

  if (actualUsedPercent >= 100) {
    etaSeconds = 0;
    exhaustsAt = new Date(nowMs).toISOString();
  } else if (elapsedSec > 0 && actualUsedPercent > 0) {
    const ratePerSec = actualUsedPercent / elapsedSec;
    const candidateSec = remainingCapacity / ratePerSec;
    if (candidateSec >= timeUntilResetSec) {
      willLastToReset = true;
    } else {
      etaSeconds = Math.round(candidateSec);
      exhaustsAt = new Date(nowMs + candidateSec * 1000).toISOString();
    }
  } else if (elapsedSec > 0 && actualUsedPercent === 0) {
    willLastToReset = true;
  }

  return {
    stage,
    deltaPercent,
    expectedUsedPercent: Math.round(expectedUsedPercent * 10) / 10,
    actualUsedPercent: Math.round(actualUsedPercent * 10) / 10,
    etaSeconds,
    exhaustsAt,
    willLastToReset,
    speedMultiplierToReset,
  };
}

export function computeDailyBudget(
  window: UsageWindow,
  nowMs = Date.now(),
): DailyBudgetRecommendation | undefined {
  if (!window.resetsAt) return undefined;
  const resetsMs = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetsMs) || resetsMs <= nowMs) return undefined;

  const remainingDays = Math.max(
    1,
    Math.ceil((resetsMs - nowMs) / (24 * 60 * 60 * 1000)),
  );

  const remainingPct =
    window.remainingPercent ??
    (window.usedPercent !== undefined ? Math.max(0, 100 - window.usedPercent) : undefined);

  const dailyPercentBudget =
    remainingPct !== undefined
      ? Math.round((remainingPct / remainingDays) * 10) / 10
      : undefined;

  const dailyUnitBudget =
    window.remaining !== undefined
      ? Math.round((window.remaining / remainingDays) * 100) / 100
      : undefined;

  if (dailyPercentBudget === undefined && dailyUnitBudget === undefined) {
    return undefined;
  }

  return {
    dailyPercentBudget,
    dailyUnitBudget,
    unit: window.unit,
    remainingDays,
  };
}
