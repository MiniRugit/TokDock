import {
  findFreeModels,
  type FreeTaskCategory,
} from "@/lib/free-finder/catalog";
import { getBundledBaselineEntries } from "@/lib/pricing/catalog";
import { providerCache } from "@/lib/providers/snapshot-cache";
import type { ProviderId, ProviderSnapshot } from "@/lib/providers/types";
import { getSettings } from "@/lib/settings/store";
import { listSubscriptions, type SubscriptionRecord } from "@/lib/subscriptions/store";

export type RoutingStrategy =
  | "free_first"
  | "subscription_first"
  | "best_quality"
  | "balanced"
  | "privacy_first";

export interface RouterInput {
  task: FreeTaskCategory;
  strategy: RoutingStrategy;
  requiresVision?: boolean;
  requiresTools?: boolean;
  minContext?: number;
  maxCostPerMillionUsd?: number;
  strictZeroCost?: boolean;
  zeroAdditionalCost?: boolean;
  snapshots?: ProviderSnapshot[];
}

export interface RouteCandidate {
  rank: number;
  target: string;
  provider: string;
  providerId?: ProviderId;
  channel: "local" | "free_tier" | "subscription" | "payg_api";
  estimatedInputPerMillionUsd: number;
  estimatedOutputPerMillionUsd: number;
  remainingPercent?: number;
  resetsAt?: string;
  availability: "available" | "not_connected" | "depleted";
  rationale: string;
}

export interface RouterRecommendation {
  strategy: RoutingStrategy;
  task: FreeTaskCategory;
  strictZeroCostApplied: boolean;
  zeroAdditionalCostApplied: boolean;
  primary: RouteCandidate;
  candidates: RouteCandidate[];
  unconfiguredOrDepleted: RouteCandidate[];
}

function realProviderForModel(modelId: string): {
  provider: string;
  providerId: ProviderId;
} {
  const lower = modelId.toLowerCase();
  if (lower.startsWith("gpt-") || lower.startsWith("o3") || lower.startsWith("o4")) {
    return { provider: "OpenAI", providerId: "openai" };
  }
  if (lower.startsWith("claude-")) {
    return { provider: "Anthropic", providerId: "anthropic" };
  }
  if (lower.startsWith("gemini-")) {
    return { provider: "Google Vertex AI / Gemini", providerId: "vertexai" };
  }
  if (lower.startsWith("grok-")) {
    return { provider: "xAI", providerId: "grok" };
  }
  if (lower.startsWith("deepseek-")) {
    return { provider: "DeepSeek", providerId: "deepseek" };
  }
  return { provider: "OpenRouter", providerId: "openrouter" };
}

function snapshotHealth(
  providerId: ProviderId | undefined,
  snapshots?: ProviderSnapshot[],
): {
  status: "available" | "not_connected" | "depleted";
  remainingPercent?: number;
  resetsAt?: string;
  accountLabel?: string;
} {
  if (!providerId || !snapshots) {
    return { status: "available" };
  }
  const matching = snapshots.filter(
    (s) => s.provider === providerId && s.status === "ok",
  );
  if (matching.length === 0) {
    return { status: "not_connected" };
  }

  let best: {
    remainingPercent?: number;
    resetsAt?: string;
    accountLabel?: string;
  } | null = null;

  for (const snap of matching) {
    if (snap.windows.length === 0) {
      return { status: "available", accountLabel: snap.account.label };
    }
    const worstUsed = Math.max(...snap.windows.map((w) => w.usedPercent ?? 0));
    const rem = Math.max(0, Math.round(100 - worstUsed));
    const hasExplicitZero = snap.windows.some(
      (w) => w.remainingPercent === 0 && (w.usedPercent ?? 100) >= 99.5,
    );
    if (worstUsed < 100 && rem > 0 && !hasExplicitZero) {
      const nextReset = snap.windows.find((w) => w.resetsAt)?.resetsAt;
      if (!best || rem > (best.remainingPercent ?? 0)) {
        best = {
          remainingPercent: rem,
          resetsAt: nextReset,
          accountLabel: snap.account.label,
        };
      }
    }
  }

  if (best) {
    return {
      status: "available",
      remainingPercent: best.remainingPercent,
      resetsAt: best.resetsAt,
      accountLabel: best.accountLabel,
    };
  }

  const resetsAt = matching
    .flatMap((s) => s.windows.map((w) => w.resetsAt))
    .filter((r): r is string => Boolean(r))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];

  return { status: "depleted", remainingPercent: 0, resetsAt };
}

export function recommendRouteSync(
  input: RouterInput,
  subscriptions: SubscriptionRecord[] = [],
  snapshots?: ProviderSnapshot[],
): RouterRecommendation {
  const effectiveStrategy: RoutingStrategy = input.strictZeroCost
    ? "free_first"
    : input.zeroAdditionalCost &&
        input.strategy !== "free_first" &&
        input.strategy !== "privacy_first"
      ? "subscription_first"
      : input.strategy;

  const freeMatches = findFreeModels({
    task: input.task,
    requiresVision: input.requiresVision,
    requiresTools: input.requiresTools,
    minContext: input.minContext,
  });

  const baseline = getBundledBaselineEntries();
  const available: RouteCandidate[] = [];
  const unavailable: RouteCandidate[] = [];

  if (effectiveStrategy === "privacy_first") {
    for (const m of freeMatches.filter((x) => x.localOnly)) {
      available.push({
        rank: 0,
        target: m.modelSlug,
        provider: m.provider,
        providerId: m.providerId,
        channel: "local",
        estimatedInputPerMillionUsd: 0,
        estimatedOutputPerMillionUsd: 0,
        availability: "available",
        rationale:
          "100% local execution on your Mac (zero cloud prompt transmission, €0 cost).",
      });
    }
  }

  if (
    effectiveStrategy === "subscription_first" ||
    effectiveStrategy === "balanced" ||
    effectiveStrategy === "best_quality"
  ) {
    // Check connected subscription snapshots + saved subscriptions
    const subPairs: Array<{
      providerId: ProviderId;
      model: string;
      label: string;
    }> = [
      { providerId: "codex", model: "gpt-6.2-sol", label: "Codex" },
      { providerId: "claude", model: "claude-sonnet-5-5", label: "Claude" },
      { providerId: "antigravity", model: "gemini-4-argon", label: "Antigravity" },
      { providerId: "grok-bot", model: "grok-4", label: "Grok Bot" },
    ];

    for (const pair of subPairs) {
      const hasSavedSub = subscriptions.some((s) => s.provider === pair.providerId);
      const health = snapshotHealth(pair.providerId, snapshots);
      if (!hasSavedSub && health.status === "not_connected") continue;

      const candidate: RouteCandidate = {
        rank: 0,
        target: pair.model,
        provider: pair.label,
        providerId: pair.providerId,
        channel: "subscription",
        estimatedInputPerMillionUsd: 0,
        estimatedOutputPerMillionUsd: 0,
        remainingPercent: health.remainingPercent,
        resetsAt: health.resetsAt,
        availability: health.status,
        rationale:
          health.status === "depleted"
            ? `${pair.label} quota is currently at 0% remaining.`
            : health.status === "not_connected"
              ? `${pair.label} account is not connected.`
              : `Included in active ${pair.label} subscription${
                  health.remainingPercent !== undefined
                    ? ` (${health.remainingPercent}% quota remaining)`
                    : ""
                }.`,
      };
      if (health.status === "available") available.push(candidate);
      else unavailable.push(candidate);
    }
  }

  for (const m of freeMatches) {
    if (effectiveStrategy === "privacy_first" && !m.localOnly) continue;
    const health = m.localOnly
      ? { status: "available" as const }
      : snapshotHealth(m.providerId, snapshots);

    if (
      available.some((c) => c.target === m.modelSlug && c.provider === m.provider)
    ) {
      continue;
    }

    const cand: RouteCandidate = {
      rank: 0,
      target: m.modelSlug,
      provider: m.provider,
      providerId: m.providerId,
      channel: m.localOnly ? "local" : "free_tier",
      estimatedInputPerMillionUsd: 0,
      estimatedOutputPerMillionUsd: 0,
      availability: health.status,
      rationale:
        health.status === "not_connected"
          ? `Free tier available once ${m.provider} is connected (${m.rateLimits.notes}).`
          : `Verified $0 tier (${m.rateLimits.notes}).`,
    };
    if (health.status === "available") available.push(cand);
    else unavailable.push(cand);
  }

  if (
    !input.strictZeroCost &&
    !input.zeroAdditionalCost &&
    effectiveStrategy !== "privacy_first"
  ) {
    const paygOrder =
      effectiveStrategy === "best_quality"
        ? ["claude-opus-5-5", "gpt-6.2-astra", "gpt-6.2-sol", "gemini-4-neon"]
        : ["gpt-6.2-sol", "claude-sonnet-5-5", "gemini-4-argon", "deepseek-chat"];

    for (const modelId of paygOrder) {
      const entry = baseline[modelId];
      if (!entry) continue;
      if (
        input.maxCostPerMillionUsd !== undefined &&
        entry.outputPerMillionUsd > input.maxCostPerMillionUsd
      ) {
        continue;
      }
      const real = realProviderForModel(modelId);
      const health = snapshotHealth(real.providerId, snapshots);
      const cand: RouteCandidate = {
        rank: 0,
        target: modelId,
        provider: real.provider,
        providerId: real.providerId,
        channel: "payg_api",
        estimatedInputPerMillionUsd: entry.inputPerMillionUsd,
        estimatedOutputPerMillionUsd: entry.outputPerMillionUsd,
        remainingPercent: health.remainingPercent,
        resetsAt: health.resetsAt,
        availability: health.status,
        rationale:
          health.status === "available"
            ? `Pay-as-you-go via ${real.provider} ($${entry.inputPerMillionUsd}/1M in, $${entry.outputPerMillionUsd}/1M out).`
            : `${real.provider} API key not connected ($${entry.inputPerMillionUsd}/1M in, $${entry.outputPerMillionUsd}/1M out).`,
      };
      if (health.status === "available") available.push(cand);
      else unavailable.push(cand);
    }
  }

  if (available.length === 0) {
    available.push({
      rank: 1,
      target: "qwen2.5-coder:14b",
      provider: "Ollama (Local)",
      providerId: "ollama",
      channel: "local",
      estimatedInputPerMillionUsd: 0,
      estimatedOutputPerMillionUsd: 0,
      availability: "available",
      rationale: "Fallback local zero-cost open-weights model (run `ollama serve`).",
    });
  }

  const channelRank = (c: RouteCandidate["channel"]): number => {
    if (effectiveStrategy === "privacy_first") {
      return c === "local" ? 0 : 1;
    }
    if (c === "subscription") return 0;
    if (c === "free_tier") return 1;
    if (c === "local") return 2;
    return 3;
  };
  available.sort((a, b) => {
    const cr = channelRank(a.channel) - channelRank(b.channel);
    if (cr !== 0) return cr;
    if (a.remainingPercent !== undefined && b.remainingPercent !== undefined) {
      return b.remainingPercent - a.remainingPercent;
    }
    return 0;
  });

  const ranked = available.map((c, idx) => ({ ...c, rank: idx + 1 }));
  const unavailRanked = unavailable.map((c, idx) => ({ ...c, rank: idx + 1 }));

  return {
    strategy: effectiveStrategy,
    task: input.task,
    strictZeroCostApplied: Boolean(input.strictZeroCost),
    zeroAdditionalCostApplied: Boolean(input.zeroAdditionalCost && !input.strictZeroCost),
    primary: ranked[0],
    candidates: ranked,
    unconfiguredOrDepleted: unavailRanked,
  };
}

export async function recommendRoute(
  input: RouterInput,
): Promise<RouterRecommendation> {
  const [subs, settings] = await Promise.all([
    listSubscriptions().catch(() => []),
    getSettings().catch(() => null),
  ]);

  const snapshots = input.snapshots ??
    Object.values((await providerCache.read(false)).snapshots).flat();

  const strictZeroCost =
    input.strictZeroCost ?? settings?.budgetMode?.strictZeroCostGuard ?? false;
  const zeroAdditionalCost =
    input.zeroAdditionalCost ??
    (Boolean(settings?.budgetMode?.zeroAdditionalCostGuard) ||
      settings?.budgetMode?.preset === "zero_additional_cost");
  return recommendRouteSync(
    { ...input, strictZeroCost, zeroAdditionalCost },
    subs,
    snapshots,
  );
}
