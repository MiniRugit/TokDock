import type { ProviderId, ProviderSnapshot } from "@/lib/providers/types";
import type { BillingCycle, SubscriptionCurrency } from "./store";

export interface InferredPlanDefaults {
  planName: string;
  pricePaid: number;
  currency: SubscriptionCurrency;
  billingCycle: BillingCycle;
  isFree: boolean;
  renewsAt?: string;
  activatedAt?: string;
}

function isoIfValid(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function inferPlanPricing(
  provider: ProviderId,
  detectedPlan?: string,
): {
  planName: string;
  pricePaid?: number;
  currency: SubscriptionCurrency;
  billingCycle: BillingCycle;
  isFree: boolean;
} {
  const plan = (detectedPlan ?? "").trim();
  const lower = plan.toLowerCase();

  if (/\bfree\b/i.test(lower) || provider === "opencode") {
    return {
      planName: plan || "Free",
      pricePaid: 0,
      currency: "USD",
      billingCycle: "monthly",
      isFree: true,
    };
  }

  switch (provider) {
    case "codex":
      if (lower.includes("pro")) {
        return { planName: plan || "Pro", pricePaid: 200, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("team")) {
        return { planName: plan || "Team", pricePaid: 25, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("plus") || !lower) {
        return { planName: plan || "Plus", pricePaid: 20, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      break;
    case "claude":
      if (lower.includes("max")) {
        const price = lower.includes("200") || lower.includes("20x") ? 200 : 100;
        return { planName: plan || "Max", pricePaid: price, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("team")) {
        return { planName: plan || "Team", pricePaid: 25, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("pro") || !lower) {
        return { planName: plan || "Pro", pricePaid: 20, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      break;
    case "cursor":
      if (lower.includes("ultra")) {
        return { planName: plan || "Ultra", pricePaid: 200, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("business") || lower.includes("team")) {
        return { planName: plan || "Business", pricePaid: 40, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("pro") || !lower) {
        return { planName: plan || "Pro", pricePaid: 20, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      break;
    case "copilot":
      if (lower.includes("pro+") || lower.includes("pro_plus")) {
        return { planName: plan || "Pro+", pricePaid: 39, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("business")) {
        return { planName: plan || "Business", pricePaid: 19, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("pro") || lower.includes("individual") || !lower) {
        return { planName: plan || "Pro", pricePaid: 10, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      break;
    case "windsurf":
      if (lower.includes("pro") || !lower) {
        return { planName: plan || "Pro", pricePaid: 15, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      break;
    case "antigravity":
      if (lower.includes("ultra")) {
        return { planName: plan || "AI Ultra", pricePaid: 250, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("pro") || lower.includes("ai_pro") || !lower) {
        return { planName: plan || "AI Pro", pricePaid: 20, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      break;
    case "opencode-go":
      return { planName: plan || "OpenCode Go", pricePaid: 10, currency: "USD", billingCycle: "monthly", isFree: false };
    case "grok":
    case "grok-bot":
      if (lower.includes("supergrok")) {
        return { planName: plan || "SuperGrok", pricePaid: 30, currency: "EUR", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("premium+") || lower.includes("premium_plus")) {
        return { planName: plan || "Premium+", pricePaid: 16, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      if (lower.includes("premium")) {
        return { planName: plan || "Premium", pricePaid: 8, currency: "USD", billingCycle: "monthly", isFree: false };
      }
      return { planName: plan || "The X Subscription", pricePaid: 30, currency: "EUR", billingCycle: "monthly", isFree: false };
    default:
      break;
  }

  return {
    planName: plan || "Detected Subscription",
    pricePaid: undefined,
    currency: "USD",
    billingCycle: "monthly",
    isFree: false,
  };
}

export function inferSubscriptionDefaults(
  snap: ProviderSnapshot,
): InferredPlanDefaults {
  const pricing = inferPlanPricing(snap.provider, snap.account.plan);
  const rawPrice =
    typeof snap.raw?.plan_price_usd === "number" &&
    Number.isFinite(snap.raw.plan_price_usd) &&
    snap.raw.plan_price_usd >= 0
      ? snap.raw.plan_price_usd
      : undefined;

  const monthlyWin = snap.windows.find((w) => w.kind === "monthly" && w.resetsAt);
  const renewsAt =
    isoIfValid(snap.raw?.renews_at) ??
    isoIfValid(snap.raw?.period_end) ??
    isoIfValid(monthlyWin?.resetsAt);
  const activatedAt =
    isoIfValid(snap.raw?.activated_at) ??
    isoIfValid(snap.raw?.period_start);

  const pricePaid = rawPrice ?? pricing.pricePaid ?? 0;
  return {
    planName: pricing.planName,
    pricePaid,
    currency: pricing.currency,
    billingCycle: pricing.billingCycle,
    isFree: pricing.isFree || (rawPrice === 0 && pricing.pricePaid === undefined),
    renewsAt,
    activatedAt,
  };
}
