import type { TokenUsageEvent } from "@/lib/collector/types";
import { calculateEventCostSync } from "@/lib/pricing/calculator";
import { getBundledBaselineEntries } from "@/lib/pricing/catalog";

export interface PricedEventResult {
  costUsd: number;
  matchedModel?: string;
  pricingDate?: string;
  unpriced: boolean;
  isFree?: boolean;
}

const BUNDLED_ENTRIES = getBundledBaselineEntries();

/**
 * Synchronous baseline estimator (kept for direct unit tests and fast lookups).
 * For full catalog + user overrides, use `calculateEventCost` / `calculateEventCostSync`.
 */
export function estimateEventApiCost(event: TokenUsageEvent): PricedEventResult {
  const res = calculateEventCostSync(event, BUNDLED_ENTRIES, {});
  return {
    costUsd: res.costUsd,
    matchedModel: res.resolved.matchedKey,
    pricingDate: res.pricingDate,
    unpriced: res.unpriced,
    isFree: res.isFree,
  };
}
