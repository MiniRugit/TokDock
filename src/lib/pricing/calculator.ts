import type { TokenUsageEvent } from "@/lib/collector/types";
import { loadPricingCatalog } from "./catalog";
import { resolveModelId } from "./resolver";
import type { CostCalculationResult, PricingEntry, ResolvedModel } from "./types";

export function calculateEventCostSync(
  event: TokenUsageEvent,
  entries: Record<string, PricingEntry>,
  overrides: Record<string, PricingEntry> = {},
): CostCalculationResult {
  const resolved: ResolvedModel = resolveModelId(event.model, entries, overrides);

  // 1. Client-recorded positive cost takes precedence as client_reported
  if (
    event.reportedCostUsd !== undefined &&
    Number.isFinite(event.reportedCostUsd) &&
    event.reportedCostUsd > 0
  ) {
    return {
      costUsd: event.reportedCostUsd,
      classification: "client_reported",
      isFree: false,
      unpriced: false,
      resolved,
      pricingDate: event.date,
      pricingSource: resolved.entry?.source,
      breakdown: {
        inputUsd: 0,
        cachedInputUsd: 0,
        cacheWrite5mUsd: 0,
        cacheWrite1hUsd: 0,
        outputUsd: 0,
        reasoningUsd: 0,
      },
    };
  }

  // 2. Unknown model -> never invent a price
  if (!resolved.entry || resolved.reliability === "unknown") {
    return {
      costUsd: 0,
      classification: "unknown",
      isFree: false,
      unpriced: true,
      resolved,
      breakdown: {
        inputUsd: 0,
        cachedInputUsd: 0,
        cacheWrite5mUsd: 0,
        cacheWrite1hUsd: 0,
        outputUsd: 0,
        reasoningUsd: 0,
      },
    };
  }

  const entry = resolved.entry;

  // 3. Explicit free tier ($0.00 is known-free, NOT unpriced)
  if (entry.isFree || resolved.mode === "free") {
    return {
      costUsd: 0,
      classification: "estimated_api_equivalent",
      isFree: true,
      unpriced: false,
      resolved,
      pricingDate: entry.verifiedAt,
      pricingSource: entry.source,
      breakdown: {
        inputUsd: 0,
        cachedInputUsd: 0,
        cacheWrite5mUsd: 0,
        cacheWrite1hUsd: 0,
        outputUsd: 0,
        reasoningUsd: 0,
      },
    };
  }

  const totalInputContext =
    event.inputTokens + event.cachedInputTokens + event.cacheWriteTokens;
  const isLongContext =
    entry.longContextThresholdTokens !== undefined &&
    totalInputContext > entry.longContextThresholdTokens;

  let inputRate =
    isLongContext && entry.longContextInputPerMillionUsd !== undefined
      ? entry.longContextInputPerMillionUsd
      : entry.inputPerMillionUsd;
  let outputRate =
    isLongContext && entry.longContextOutputPerMillionUsd !== undefined
      ? entry.longContextOutputPerMillionUsd
      : entry.outputPerMillionUsd;

  const multiplier =
    resolved.mode === "fast"
      ? (entry.fastMultiplier ?? 2.0)
      : resolved.mode === "priority"
        ? (entry.priorityMultiplier ?? 1.5)
        : resolved.mode === "batch"
          ? (entry.batchMultiplier ?? 0.5)
          : 1.0;

  inputRate *= multiplier;
  outputRate *= multiplier;

  const cachedRate = (entry.cachedInputPerMillionUsd ?? inputRate * 0.1) * multiplier;
  const cacheWrite5mRate =
    (entry.cacheWrite5mPerMillionUsd ?? inputRate * 1.25) * multiplier;
  const cacheWrite1hRate =
    (entry.cacheWrite1hPerMillionUsd ?? inputRate * 2.0) * multiplier;

  // Never double-count reasoning tokens when outputTokens already includes them
  const extraReasoningTokens = event.reasoningIncludedInOutput
    ? 0
    : event.reasoningTokens;
  const reasoningRate = (entry.reasoningPerMillionUsd ?? outputRate) * multiplier;

  const inputUsd = (event.inputTokens * inputRate) / 1_000_000;
  const cachedInputUsd = (event.cachedInputTokens * cachedRate) / 1_000_000;
  // Support explicit 5m/1h split if attached, otherwise 5m standard cache write
  const cacheWrite5mUsd = (event.cacheWriteTokens * cacheWrite5mRate) / 1_000_000;
  const cacheWrite1hUsd = 0 * cacheWrite1hRate;
  const outputUsd = (event.outputTokens * outputRate) / 1_000_000;
  const reasoningUsd = (extraReasoningTokens * reasoningRate) / 1_000_000;

  const costUsd =
    inputUsd +
    cachedInputUsd +
    cacheWrite5mUsd +
    cacheWrite1hUsd +
    outputUsd +
    reasoningUsd;

  return {
    costUsd,
    classification: "estimated_api_equivalent",
    isFree: false,
    unpriced: false,
    resolved,
    pricingDate: entry.verifiedAt,
    pricingSource: entry.source,
    breakdown: {
      inputUsd,
      cachedInputUsd,
      cacheWrite5mUsd,
      cacheWrite1hUsd,
      outputUsd,
      reasoningUsd,
    },
  };
}

export async function calculateEventCost(
  event: TokenUsageEvent,
): Promise<CostCalculationResult> {
  const { snapshot, overrides } = await loadPricingCatalog();
  return calculateEventCostSync(event, snapshot.entries, overrides);
}
