import assert from "node:assert/strict";
import test from "node:test";
import { parseXSubscriptionBilling } from "../src/lib/providers/x-subscription";

test("parseXSubscriptionBilling handles unified The X Subscription pool, product breakdown, prepaid balance, and monthly cap", () => {
  const parsed = parseXSubscriptionBilling(
    {
      config: {
        isUnifiedBillingUser: true,
        creditUsagePercent: 34.5,
        prepaidBalance: 1500,
        currentPeriod: {
          type: "USAGE_PERIOD_TYPE_WEEKLY",
          start: "2026-11-30T00:00:00Z",
          end: "2026-12-07T00:00:00Z",
        },
        productUsage: [
          { product: "PRODUCT_GROK_CHAT", usagePercent: 12 },
          { product: "PRODUCT_GROK_BOT", usagePercent: 8.5 },
          { product: "PRODUCT_CURSOR", usagePercent: 14 },
        ],
      },
    },
    {
      config: {
        monthlyLimit: 5000,
        used: 1200,
        billingPeriodEnd: "2026-12-31T23:59:59Z",
      },
    },
    {
      subscription_tier_display: "SuperGrok",
    },
    Date.parse("2026-12-01T12:00:00Z"),
  );

  assert.equal(parsed.unified, true);
  assert.equal(parsed.weeklyPercentUsed, 34.5);
  assert.equal(parsed.prepaidBalanceUsd, 15);
  assert.equal(parsed.monthlyCapUsedUsd, 12);
  assert.equal(parsed.monthlyCapLimitUsd, 50);
  assert.equal(parsed.monthlyCapPercentUsed, 24);
  assert.equal(parsed.planLabel, "SuperGrok");
  assert.deepEqual(
    parsed.products.map((p) => [p.label, p.percent]),
    [
      ["CHAT", 12],
      ["BOT", 8.5],
      ["CURSOR", 14],
    ],
  );
});

test("parseXSubscriptionBilling handles untouched unified pool (proto3 zero-omission)", () => {
  const parsed = parseXSubscriptionBilling(
    {
      config: {
        isUnifiedBillingUser: true,
        currentPeriod: {
          type: "USAGE_PERIOD_TYPE_WEEKLY",
          start: "2026-11-30T00:00:00Z",
          end: "2026-12-07T00:00:00Z",
        },
      },
    },
    undefined,
    undefined,
    Date.parse("2026-12-01T12:00:00Z"),
  );

  assert.equal(parsed.unified, true);
  assert.equal(parsed.weeklyPercentUsed, 0);
  assert.equal(parsed.prepaidBalanceUsd, 0);
  assert.equal(parsed.planLabel, "The X Subscription");
});

test("parseXSubscriptionBilling handles legacy non-unified Grok Build payload", () => {
  const parsed = parseXSubscriptionBilling({
    config: {
      isUnifiedBillingUser: false,
      creditUsagePercent: 60,
      productUsage: [{ product: "PRODUCT_GROK_BUILD", usagePercent: 60 }],
      currentPeriod: {
        end: "2026-12-07T00:00:00Z",
      },
    },
  });

  assert.equal(parsed.unified, false);
  assert.equal(parsed.weeklyPercentUsed, 60);
  assert.equal(parsed.prepaidBalanceUsd, undefined);
  assert.equal(parsed.products.length, 0);
});
