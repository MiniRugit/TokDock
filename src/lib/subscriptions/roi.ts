import { queryTokenUsage } from "@/lib/collector";
import type { TokenUsageEvent } from "@/lib/collector/types";
import type { ProviderId } from "@/lib/providers/types";
import { calculateEventCostSync } from "@/lib/pricing/calculator";
import { getCatalogStatus, loadPricingCatalog } from "@/lib/pricing/catalog";
import type { CatalogStatus } from "@/lib/pricing/types";
import { maskEmail } from "@/lib/settings/privacy";
import {
  listPayments,
  listSubscriptions,
  type SubscriptionPayment,
  type SubscriptionRecord,
} from "./store";

export type RoiRange = "today" | "7d" | "month" | "year" | "all";
export type DataCoverage = "full_tokens" | "quota_only" | "manual_only";

export interface SubscriptionRoiItem {
  id: string;
  provider: ProviderId;
  accountId: string;
  accountLabel: string;
  planName: string;
  billingCycle: SubscriptionRecord["billingCycle"];
  pricePaid: number;
  listPrice?: number;
  renewalPrice?: number;
  currency: SubscriptionRecord["currency"];
  fxRateToUsd: number;
  fxRateDate?: string;
  sharedPoolGroup?: string;
  poolCountedInTotal: boolean;
  realSpendUsd: number;
  paymentsInPeriodUsd: number;
  recurringMonthlyUsd: number;
  estimatedApiEquivalentUsd: number;
  theoreticalApiDeltaUsd: number;
  tokenCount: number;
  unpricedEvents: number;
  dataCoverage: DataCoverage;
  attributionMode: "exact_account" | "single_provider_local" | "provider_pooled" | "none";
  renewsAt?: string;
  trialEndsAt?: string;
  isTrial: boolean;
  autoRenew: boolean;
  daysUntilRenewal?: number;
}

export interface MonthlyTrendPoint {
  month: string;
  realSpendUsd: number;
  estimatedApiEquivalentUsd: number;
  theoreticalApiDeltaUsd: number;
}

export interface CostBreakdownRow {
  key: string;
  label: string;
  events: number;
  tokens: number;
  estimatedApiUsd: number;
  unpricedEvents: number;
}

export interface ProviderAggregateRow {
  provider: ProviderId;
  events: number;
  tokens: number;
  estimatedApiUsd: number;
  unpricedEvents: number;
  subscriptionCount: number;
  attributionNote: string;
}

export interface RoiReport {
  generatedAt: string;
  range: RoiRange;
  cutoffIso?: string;
  privacyMode: boolean;
  catalogStatus: CatalogStatus;
  summary: {
    realSpendUsd: number;
    paymentsInPeriodUsd: number;
    recurringMonthlyUsd: number;
    estimatedApiEquivalentUsd: number;
    theoreticalApiDeltaUsd: number;
    activeSubscriptions: number;
    fullTokenCount: number;
    quotaOnlyCount: number;
    manualOnlyCount: number;
    unpricedEventCount: number;
    totalEventCount: number;
    pricingCoveragePct: number;
    tokenCoveragePct: number;
    nextRenewal?: {
      accountLabel: string;
      planName: string;
      date: string;
      daysRemaining: number;
    };
  };
  tokenTotals: {
    input: number;
    cachedInput: number;
    cacheWrite: number;
    output: number;
    reasoning: number;
    total: number;
  };
  unpricedModels: Array<{
    model: string;
    provider: ProviderId;
    events: number;
    tokens: number;
  }>;
  breakdowns: {
    byModel: CostBreakdownRow[];
    byProvider: CostBreakdownRow[];
    byAccount: CostBreakdownRow[];
    byProject: CostBreakdownRow[];
  };
  items: SubscriptionRoiItem[];
  providerAggregates: ProviderAggregateRow[];
  monthlyTrend: MonthlyTrendPoint[];
  renewalsCalendar: Array<{
    id: string;
    provider: ProviderId;
    accountLabel: string;
    planName: string;
    date: string;
    daysRemaining: number;
    isTrial: boolean;
    amountUsd: number;
  }>;
}

const QUOTA_ONLY_PROVIDERS = new Set<ProviderId>([
  "antigravity",
  "cursor",
  "copilot",
  "windsurf",
  "gemini",
  "grok-bot",
]);

export function localRangeCutoffIso(
  range: RoiRange,
  nowMs = Date.now(),
): string | undefined {
  if (range === "all") return undefined;
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  if (range === "7d") d.setDate(d.getDate() - 6);
  else if (range === "month") d.setDate(d.getDate() - 29);
  else if (range === "year") d.setDate(d.getDate() - 364);
  return d.toISOString();
}

function rangeDays(range: RoiRange): number {
  switch (range) {
    case "today":
      return 1;
    case "7d":
      return 7;
    case "month":
      return 30;
    case "year":
      return 365;
    case "all":
      return 3650;
  }
}

function effectiveNetAmountUsd(sub: SubscriptionRecord): number {
  const afterDiscount = sub.pricePaid * (1 - sub.discountPercent / 100);
  const withTax = afterDiscount * (1 + sub.taxVatPercent / 100);
  return withTax * sub.fxRateToUsd;
}

function recurringMonthlyEquivalentUsd(sub: SubscriptionRecord): number {
  if (sub.billingCycle === "trial" || sub.isTrial) return 0;
  const baseUsd = effectiveNetAmountUsd(sub);
  if (sub.billingCycle === "yearly") return baseUsd / 12;
  if (sub.billingCycle === "one_time") return 0;
  return baseUsd;
}

function paymentsInRangeUsd(
  subId: string,
  payments: SubscriptionPayment[],
  cutoffIso: string | undefined,
): number {
  return payments
    .filter((p) => p.subscriptionId === subId && (!cutoffIso || p.paidAt >= cutoffIso))
    .reduce((sum, p) => sum + p.amountUsd, 0);
}

function proratedSpendUsd(
  sub: SubscriptionRecord,
  payments: SubscriptionPayment[],
  range: RoiRange,
  cutoffIso: string | undefined,
): number {
  const days = rangeDays(range);
  const paidSum = paymentsInRangeUsd(sub.id, payments, cutoffIso);
  if (paidSum > 0) {
    return paidSum;
  }

  const baseUsd = effectiveNetAmountUsd(sub);
  if (sub.billingCycle === "trial") return 0;
  if (sub.billingCycle === "one_time") return baseUsd;
  if (sub.billingCycle === "yearly") {
    return range === "all" || range === "year" ? baseUsd : (baseUsd / 365) * days;
  }
  // monthly
  if (range === "today") return baseUsd / 30;
  if (range === "7d") return (baseUsd / 30) * 7;
  if (range === "month") return baseUsd;
  if (range === "year") return baseUsd * 12;
  return baseUsd;
}

function matchEventsForSubscription(
  sub: SubscriptionRecord,
  events: TokenUsageEvent[],
  subsPerProvider: number,
): { matched: TokenUsageEvent[]; attributionMode: SubscriptionRoiItem["attributionMode"] } {
  const providerEvents = events.filter((e) => e.provider === sub.provider);
  if (providerEvents.length === 0) {
    return { matched: [], attributionMode: "none" };
  }
  const exact = providerEvents.filter(
    (e) =>
      e.accountId === sub.accountId ||
      e.accountId === sub.accountLabel ||
      e.accountId === "local",
  );
  if (exact.length > 0) {
    return { matched: exact, attributionMode: "exact_account" };
  }
  if (subsPerProvider === 1) {
    const localSingle = providerEvents.filter(
      (e) => e.accountId === `${sub.provider}-local`,
    );
    if (localSingle.length > 0) {
      return { matched: localSingle, attributionMode: "single_provider_local" };
    }
  }
  if (providerEvents.some((e) => e.accountId.endsWith("-unknown"))) {
    return { matched: [], attributionMode: "provider_pooled" };
  }
  return { matched: [], attributionMode: "none" };
}

export async function computeRoiReport(options: {
  range?: RoiRange;
  privacyMode?: boolean;
  nowMs?: number;
} = {}): Promise<RoiReport> {
  const range = options.range ?? "month";
  const privacyMode = options.privacyMode ?? false;
  const nowMs = options.nowMs ?? Date.now();
  const cutoffIso = localRangeCutoffIso(range, nowMs);

  const [subs, payments, events, catalog, catalogStatus] = await Promise.all([
    listSubscriptions(),
    listPayments(),
    queryTokenUsage({ sinceIso: cutoffIso, nowMs }),
    loadPricingCatalog(),
    getCatalogStatus(),
  ]);

  const seenPools = new Set<string>();
  const items: SubscriptionRoiItem[] = [];
  const subsCountByProvider = new Map<ProviderId, number>();
  for (const s of subs) {
    subsCountByProvider.set(s.provider, (subsCountByProvider.get(s.provider) ?? 0) + 1);
  }
  let totalRealSpendUsd = 0;
  let totalPaymentsInPeriodUsd = 0;
  let totalRecurringMonthlyUsd = 0;
  let totalApiEqUsd = 0;
  let unpricedEventCount = 0;
  let pricedTokens = 0;
  let totalTokensAll = 0;
  let fullTokenCount = 0;
  let quotaOnlyCount = 0;
  let manualOnlyCount = 0;

  const tokenTotals = {
    input: 0,
    cachedInput: 0,
    cacheWrite: 0,
    output: 0,
    reasoning: 0,
    total: 0,
  };

  const unpricedMap = new Map<
    string,
    { model: string; provider: ProviderId; events: number; tokens: number }
  >();
  const byModelMap = new Map<string, CostBreakdownRow>();
  const byProviderMap = new Map<string, CostBreakdownRow>();
  const byAccountMap = new Map<string, CostBreakdownRow>();
  const byProjectMap = new Map<string, CostBreakdownRow>();

  const addRow = (
    map: Map<string, CostBreakdownRow>,
    key: string,
    label: string,
    tokens: number,
    costUsd: number,
    unpriced: boolean,
  ) => {
    const row = map.get(key) ?? {
      key,
      label,
      events: 0,
      tokens: 0,
      estimatedApiUsd: 0,
      unpricedEvents: 0,
    };
    row.events += 1;
    row.tokens += tokens;
    row.estimatedApiUsd += costUsd;
    if (unpriced) row.unpricedEvents += 1;
    map.set(key, row);
  };

  // Pre-compute cost for every event once using Pricing Engine V2
  const pricedEvents = new Map<
    string,
    ReturnType<typeof calculateEventCostSync>
  >();
  for (const ev of events) {
    const priced = calculateEventCostSync(
      ev,
      catalog.snapshot.entries,
      catalog.overrides,
    );
    pricedEvents.set(ev.eventKey, priced);
    const evTokens =
      ev.inputTokens +
      ev.cachedInputTokens +
      ev.cacheWriteTokens +
      ev.outputTokens;
    tokenTotals.input += ev.inputTokens;
    tokenTotals.cachedInput += ev.cachedInputTokens;
    tokenTotals.cacheWrite += ev.cacheWriteTokens;
    tokenTotals.output += ev.outputTokens;
    tokenTotals.reasoning += ev.reasoningTokens;
    tokenTotals.total += evTokens;
    totalTokensAll += evTokens;

    if (priced.unpriced) {
      unpricedEventCount += 1;
      const uKey = `${ev.provider}:${ev.model}`;
      const u = unpricedMap.get(uKey) ?? {
        model: ev.model,
        provider: ev.provider,
        events: 0,
        tokens: 0,
      };
      u.events += 1;
      u.tokens += evTokens;
      unpricedMap.set(uKey, u);
    } else {
      pricedTokens += evTokens;
    }

    const acctLabel = privacyMode
      ? ev.accountId.includes("@")
        ? maskEmail(ev.accountId)
        : `${ev.accountId.slice(0, 2)}***`
      : ev.accountId;
    const projLabel = privacyMode
      ? ev.projectKey.split("/").pop() || "project"
      : ev.projectKey;

    addRow(byModelMap, ev.model, ev.model, evTokens, priced.costUsd, priced.unpriced);
    addRow(byProviderMap, ev.provider, ev.provider, evTokens, priced.costUsd, priced.unpriced);
    addRow(byAccountMap, `${ev.provider}:${acctLabel}`, `${ev.provider} · ${acctLabel}`, evTokens, priced.costUsd, priced.unpriced);
    addRow(byProjectMap, projLabel, projLabel, evTokens, priced.costUsd, priced.unpriced);
  }

  // Group events by month for trend chart
  const monthBuckets = new Map<
    string,
    { spend: number; apiEq: number }
  >();

  for (const sub of subs) {
    const { matched: matchedEvents, attributionMode } = matchEventsForSubscription(
      sub,
      events,
      subsCountByProvider.get(sub.provider) ?? 1,
    );
    const hasTokens = matchedEvents.length > 0;
    const isQuotaOnly = !hasTokens && QUOTA_ONLY_PROVIDERS.has(sub.provider);
    const dataCoverage: DataCoverage = hasTokens
      ? "full_tokens"
      : isQuotaOnly
        ? "quota_only"
        : "manual_only";

    if (dataCoverage === "full_tokens") fullTokenCount += 1;
    else if (dataCoverage === "quota_only") quotaOnlyCount += 1;
    else manualOnlyCount += 1;

    let apiEqUsd = 0;
    let tokenCount = 0;
    let subUnpriced = 0;

    if (hasTokens) {
      for (const ev of matchedEvents) {
        const priced = pricedEvents.get(ev.eventKey)!;
        apiEqUsd += priced.costUsd;
        if (priced.unpriced) {
          subUnpriced += 1;
        }
        tokenCount +=
          ev.inputTokens +
          ev.cachedInputTokens +
          ev.cacheWriteTokens +
          ev.outputTokens;
        const monthKey = ev.date.slice(0, 7);
        const bucket = monthBuckets.get(monthKey) ?? { spend: 0, apiEq: 0 };
        bucket.apiEq += priced.costUsd;
        monthBuckets.set(monthKey, bucket);
      }
    }

    const rawSpendUsd = proratedSpendUsd(sub, payments, range, cutoffIso);
    const subPaymentsUsd = paymentsInRangeUsd(sub.id, payments, cutoffIso);
    const subRecurringUsd = recurringMonthlyEquivalentUsd(sub);
    let poolCountedInTotal = true;
    if (sub.sharedPoolGroup) {
      if (seenPools.has(sub.sharedPoolGroup)) {
        poolCountedInTotal = false;
      } else {
        seenPools.add(sub.sharedPoolGroup);
      }
    }

    if (poolCountedInTotal) {
      totalRealSpendUsd += rawSpendUsd;
      totalPaymentsInPeriodUsd += subPaymentsUsd;
      totalRecurringMonthlyUsd += subRecurringUsd;
      const currentMonth = new Date(nowMs).toISOString().slice(0, 7);
      const bucket = monthBuckets.get(currentMonth) ?? { spend: 0, apiEq: 0 };
      bucket.spend += rawSpendUsd;
      monthBuckets.set(currentMonth, bucket);
    }
    totalApiEqUsd += apiEqUsd;

    const targetRenewal = sub.isTrial ? sub.trialEndsAt ?? sub.renewsAt : sub.renewsAt;
    const daysUntilRenewal = targetRenewal
      ? Math.ceil((Date.parse(targetRenewal) - nowMs) / (24 * 60 * 60 * 1000))
      : undefined;

    const maskText = (val: string) =>
      val.includes("@") ? maskEmail(val) : `${val.slice(0, 2)}***`;
    const label = privacyMode ? maskText(sub.accountLabel) : sub.accountLabel;

    items.push({
      id: sub.id,
      provider: sub.provider,
      accountId: privacyMode ? maskText(sub.accountId) : sub.accountId,
      accountLabel: label,
      planName: sub.planName,
      billingCycle: sub.billingCycle,
      pricePaid: sub.pricePaid,
      listPrice: sub.listPrice,
      renewalPrice: sub.renewalPrice,
      currency: sub.currency,
      fxRateToUsd: sub.fxRateToUsd,
      fxRateDate: sub.fxRateDate,
      sharedPoolGroup: sub.sharedPoolGroup,
      poolCountedInTotal,
      realSpendUsd: Number(rawSpendUsd.toFixed(2)),
      paymentsInPeriodUsd: Number(subPaymentsUsd.toFixed(2)),
      recurringMonthlyUsd: Number(subRecurringUsd.toFixed(2)),
      estimatedApiEquivalentUsd: Number(apiEqUsd.toFixed(2)),
      theoreticalApiDeltaUsd: Number((apiEqUsd - rawSpendUsd).toFixed(2)),
      tokenCount,
      unpricedEvents: subUnpriced,
      dataCoverage,
      attributionMode,
      renewsAt: sub.renewsAt,
      trialEndsAt: sub.trialEndsAt,
      isTrial: sub.isTrial,
      autoRenew: sub.autoRenew,
      daysUntilRenewal,
    });
  }

  // Also include unmatched provider token events (e.g. local CLI logs without a manual subscription entry)
  const matchedEventKeys = new Set<string>();
  for (const sub of subs) {
    const { matched } = matchEventsForSubscription(
      sub,
      events,
      subsCountByProvider.get(sub.provider) ?? 1,
    );
    for (const ev of matched) {
      matchedEventKeys.add(ev.eventKey);
    }
  }
  for (const ev of events) {
    if (matchedEventKeys.has(ev.eventKey)) continue;
    const priced = pricedEvents.get(ev.eventKey)!;
    totalApiEqUsd += priced.costUsd;
    const monthKey = ev.date.slice(0, 7);
    const bucket = monthBuckets.get(monthKey) ?? { spend: 0, apiEq: 0 };
    bucket.apiEq += priced.costUsd;
    monthBuckets.set(monthKey, bucket);
  }

  const renewalsCalendar = items
    .filter((i) => i.daysUntilRenewal !== undefined)
    .map((i) => ({
      id: i.id,
      provider: i.provider,
      accountLabel: i.accountLabel,
      planName: i.planName,
      date: (i.isTrial ? i.trialEndsAt ?? i.renewsAt : i.renewsAt) ?? "",
      daysRemaining: i.daysUntilRenewal ?? 0,
      isTrial: i.isTrial,
      amountUsd: i.realSpendUsd,
    }))
    .sort((a, b) => a.daysRemaining - b.daysRemaining);

  const upcoming = renewalsCalendar.find((r) => r.daysRemaining >= 0);

  const monthlyTrend: MonthlyTrendPoint[] = Array.from(monthBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      realSpendUsd: Number(v.spend.toFixed(2)),
      estimatedApiEquivalentUsd: Number(v.apiEq.toFixed(2)),
      theoreticalApiDeltaUsd: Number((v.apiEq - v.spend).toFixed(2)),
    }));

  const sortRows = (m: Map<string, CostBreakdownRow>) =>
    Array.from(m.values())
      .map((r) => ({ ...r, estimatedApiUsd: Number(r.estimatedApiUsd.toFixed(4)) }))
      .sort((a, b) => b.estimatedApiUsd - a.estimatedApiUsd || b.tokens - a.tokens);

  const totalEventCount = events.length;
  const pricingCoveragePct =
    totalEventCount > 0
      ? Number((((totalEventCount - unpricedEventCount) / totalEventCount) * 100).toFixed(2))
      : 100;
  const tokenCoveragePct =
    totalTokensAll > 0
      ? Number(((pricedTokens / totalTokensAll) * 100).toFixed(2))
      : 100;

  const providerAggregates: ProviderAggregateRow[] = Array.from(byProviderMap.values())
    .map((r) => {
      const prov = r.key as ProviderId;
      const subCount = subsCountByProvider.get(prov) ?? 0;
      const hasUnknown = events.some(
        (e) => e.provider === prov && e.accountId.endsWith("-unknown"),
      );
      return {
        provider: prov,
        events: r.events,
        tokens: r.tokens,
        estimatedApiUsd: Number(r.estimatedApiUsd.toFixed(2)),
        unpricedEvents: r.unpricedEvents,
        subscriptionCount: subCount,
        attributionNote: hasUnknown
          ? "Local logs do not identify individual accounts; shown aggregated by provider."
          : subCount === 1
            ? "Attributed to the single confirmed local account."
            : "Aggregated across local provider events.",
      };
    })
    .sort((a, b) => b.estimatedApiUsd - a.estimatedApiUsd || b.tokens - a.tokens);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    range,
    cutoffIso,
    privacyMode,
    catalogStatus,
    summary: {
      realSpendUsd: Number(totalRealSpendUsd.toFixed(2)),
      paymentsInPeriodUsd: Number(totalPaymentsInPeriodUsd.toFixed(2)),
      recurringMonthlyUsd: Number(totalRecurringMonthlyUsd.toFixed(2)),
      estimatedApiEquivalentUsd: Number(totalApiEqUsd.toFixed(2)),
      theoreticalApiDeltaUsd: Number((totalApiEqUsd - totalRealSpendUsd).toFixed(2)),
      activeSubscriptions: subs.length,
      fullTokenCount,
      quotaOnlyCount,
      manualOnlyCount,
      unpricedEventCount,
      totalEventCount,
      pricingCoveragePct,
      tokenCoveragePct,
      nextRenewal: upcoming
        ? {
            accountLabel: upcoming.accountLabel,
            planName: upcoming.planName,
            date: upcoming.date,
            daysRemaining: upcoming.daysRemaining,
          }
        : undefined,
    },
    tokenTotals,
    unpricedModels: Array.from(unpricedMap.values()).sort((a, b) => b.events - a.events),
    breakdowns: {
      byModel: sortRows(byModelMap),
      byProvider: sortRows(byProviderMap),
      byAccount: sortRows(byAccountMap),
      byProject: sortRows(byProjectMap),
    },
    items,
    providerAggregates,
    monthlyTrend,
    renewalsCalendar,
  };
}

export function exportRoiCsv(report: RoiReport): string {
  const header = [
    "provider",
    "account_label",
    "plan_name",
    "billing_cycle",
    "data_coverage",
    "real_spend_usd",
    "estimated_api_equivalent_usd",
    "theoretical_api_delta_usd",
    "tokens",
    "pool_group",
    "pool_counted",
    "renews_at",
  ].join(",");

  const escapeCsv = (val: string | number | boolean | undefined) => {
    const str = val === undefined ? "" : String(val);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };

  const rows = report.items.map((item) =>
    [
      item.provider,
      item.accountLabel,
      item.planName,
      item.billingCycle,
      item.dataCoverage,
      item.realSpendUsd,
      item.estimatedApiEquivalentUsd,
      item.theoreticalApiDeltaUsd,
      item.tokenCount,
      item.sharedPoolGroup,
      item.poolCountedInTotal,
      item.renewsAt,
    ]
      .map(escapeCsv)
      .join(","),
  );

  return [header, ...rows].join("\n");
}
