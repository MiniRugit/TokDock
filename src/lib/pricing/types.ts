export type PricingSource =
  | "official"
  | "litellm"
  | "models_dev"
  | "openrouter"
  | "documented_override"
  | "user_override";

export type PricingReliability =
  | "official_exact"
  | "verified_alias"
  | "documented_estimate"
  | "user_override"
  | "unknown";

export type CostClassification =
  | "billed_spend"
  | "client_reported"
  | "estimated_api_equivalent"
  | "unknown";

export type PricingMode = "standard" | "free" | "fast" | "flex" | "priority" | "batch";

export interface PricingEntry {
  modelKey: string;
  source: PricingSource;
  verifiedAt: string;
  effectiveFrom: string;
  inputPerMillionUsd: number;
  cachedInputPerMillionUsd?: number;
  cacheWrite5mPerMillionUsd?: number;
  cacheWrite1hPerMillionUsd?: number;
  outputPerMillionUsd: number;
  reasoningPerMillionUsd?: number;
  longContextThresholdTokens?: number;
  longContextInputPerMillionUsd?: number;
  longContextOutputPerMillionUsd?: number;
  fastMultiplier?: number;
  priorityMultiplier?: number;
  batchMultiplier?: number;
  isFree?: boolean;
  contextWindow?: number;
  capabilities?: {
    toolCall?: boolean;
    reasoning?: boolean;
    vision?: boolean;
  };
}

export interface PricingSnapshot {
  version: 2;
  updatedAt: string;
  sources: Record<string, { fetchedAt: string; entryCount: number; ok: boolean; error?: string }>;
  entries: Record<string, PricingEntry>;
}

export interface ResolvedModel {
  originalModelId: string;
  normalizedModelId: string;
  matchedKey?: string;
  servingProvider?: string;
  mode: PricingMode;
  reliability: PricingReliability;
  entry?: PricingEntry;
  reason: string;
}

export interface CostCalculationResult {
  costUsd: number;
  classification: CostClassification;
  isFree: boolean;
  unpriced: boolean;
  resolved: ResolvedModel;
  pricingDate?: string;
  pricingSource?: PricingSource;
  breakdown: {
    inputUsd: number;
    cachedInputUsd: number;
    cacheWrite5mUsd: number;
    cacheWrite1hUsd: number;
    outputUsd: number;
    reasoningUsd: number;
  };
}

export interface CatalogStatus {
  snapshotUpdatedAt: string;
  totalEntries: number;
  overrideCount: number;
  sources: PricingSnapshot["sources"];
  offlineFallback: boolean;
}
