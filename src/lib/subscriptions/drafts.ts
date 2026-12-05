import { defaultProviderRegistry } from "@/lib/providers/registry";
import { providerCache } from "@/lib/providers/snapshot-cache";
import type { ProviderId, ProviderSnapshot } from "@/lib/providers/types";
import { inferPlanPricing, inferSubscriptionDefaults } from "./plan-defaults";
import type { BillingCycle, SubscriptionCurrency, SubscriptionRecord } from "./store";

export interface SubscriptionDraft {
  provider: ProviderId;
  accountId: string;
  accountLabel: string;
  detectedPlan: string;
  sharedPoolGroupHint?: string;
  suggestedPrice?: number;
  suggestedCurrency?: SubscriptionCurrency;
  suggestedCycle?: BillingCycle;
  detectedRenewsAt?: string;
  detectedActivatedAt?: string;
  isFree?: boolean;
}

const SUBSCRIPTION_PROVIDERS = new Set<ProviderId>([
  "codex",
  "antigravity",
  "grok",
  "grok-bot",
  "claude",
  "cursor",
  "copilot",
  "opencode-go",
  "opencode",
]);

export async function detectSubscriptionDrafts(
  savedSubs: SubscriptionRecord[],
  injectedSnapshots?: ProviderSnapshot[],
): Promise<SubscriptionDraft[]> {
  let snapshots = injectedSnapshots;
  if (!snapshots) {
    // Read from the warm snapshot cache first so /subscriptions loads instantaneously.
    const cached = await providerCache.read(false).catch(() => null);
    const cachedList = cached
      ? Object.entries(cached.snapshots)
          .filter(([id]) => SUBSCRIPTION_PROVIDERS.has(id as ProviderId))
          .flatMap(([, list]) => list ?? [])
      : [];

    if (cachedList.length > 0) {
      snapshots = cachedList;
    } else {
      const plugins = defaultProviderRegistry
        .list()
        .filter((p) => SUBSCRIPTION_PROVIDERS.has(p.id));
      const settled = await Promise.allSettled(
        plugins.map((p) => p.fetchSnapshots()),
      );
      snapshots = settled.flatMap((r) =>
        r.status === "fulfilled" ? r.value : [],
      );
    }
  }

  const existingKeys = new Set(
    savedSubs.map((s) => `${s.provider}:${s.accountId}`),
  );
  const existingLabels = new Set(
    savedSubs.map((s) => `${s.provider}:${s.accountLabel}`),
  );

  const drafts: SubscriptionDraft[] = [];
  const seenDrafts = new Set<string>();

  for (const snap of snapshots) {
    if (!SUBSCRIPTION_PROVIDERS.has(snap.provider) && snap.category !== "subscription") continue;
    if (snap.status !== "ok") continue;
    const key = `${snap.provider}:${snap.account.id}`;
    const labelKey = `${snap.provider}:${snap.account.label}`;
    if (existingKeys.has(key) || existingLabels.has(labelKey)) continue;
    if (seenDrafts.has(key)) continue;
    seenDrafts.add(key);

    const pricing = inferPlanPricing(snap.provider, snap.account.plan);
    const defaults = inferSubscriptionDefaults(snap);

    drafts.push({
      provider: snap.provider,
      accountId: snap.account.id,
      accountLabel: snap.account.label,
      detectedPlan: pricing.planName,
      sharedPoolGroupHint:
        snap.provider === "grok-bot" ? "x-subscription" : undefined,
      suggestedPrice:
        pricing.pricePaid !== undefined ? defaults.pricePaid : undefined,
      suggestedCurrency: defaults.currency,
      suggestedCycle: defaults.billingCycle,
      detectedRenewsAt: defaults.renewsAt,
      detectedActivatedAt: defaults.activatedAt,
      isFree: defaults.isFree,
    });
  }

  return drafts;
}
