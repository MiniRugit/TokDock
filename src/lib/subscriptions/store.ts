import { randomUUID } from "node:crypto";
import {
  ensureSharedSqliteDb,
  runSqlite,
  sqlNullableNumber,
  sqlNullableString,
  sqlString,
} from "@/lib/db/sqlite";
import { PROVIDER_IDS, type ProviderId } from "@/lib/providers/types";

export type BillingCycle = "monthly" | "yearly" | "one_time" | "trial";
export type SubscriptionCurrency = "USD" | "EUR" | "GBP";

export interface SubscriptionRecord {
  id: string;
  provider: ProviderId;
  accountId: string;
  accountLabel: string;
  planName: string;
  billingCycle: BillingCycle;
  pricePaid: number;
  listPrice?: number;
  renewalPrice?: number;
  currency: SubscriptionCurrency;
  fxRateToUsd: number;
  fxRateDate?: string;
  taxVatPercent: number;
  discountPercent: number;
  activatedAt?: string;
  renewsAt?: string;
  expiresAt?: string;
  autoRenew: boolean;
  isTrial: boolean;
  trialEndsAt?: string;
  sharedPoolGroup?: string;
  notes?: string;
  updatedAt: string;
}

export interface SubscriptionInput {
  id?: string;
  provider: ProviderId;
  accountId: string;
  accountLabel: string;
  planName: string;
  billingCycle: BillingCycle;
  pricePaid: number;
  listPrice?: number;
  renewalPrice?: number;
  currency?: SubscriptionCurrency;
  fxRateToUsd?: number;
  fxRateDate?: string;
  taxVatPercent?: number;
  discountPercent?: number;
  activatedAt?: string;
  renewsAt?: string;
  expiresAt?: string;
  autoRenew?: boolean;
  isTrial?: boolean;
  trialEndsAt?: string;
  sharedPoolGroup?: string;
  notes?: string;
}

export interface SubscriptionPayment {
  id: string;
  subscriptionId: string;
  paidAt: string;
  amount: number;
  currency: SubscriptionCurrency;
  amountUsd: number;
  periodStart?: string;
  periodEnd?: string;
  source: "manual" | "provider_sync";
}

export interface PaymentInput {
  subscriptionId: string;
  paidAt: string;
  amount: number;
  currency?: SubscriptionCurrency;
  fxRateToUsd?: number;
  periodStart?: string;
  periodEnd?: string;
  source?: "manual" | "provider_sync";
}

const VALID_CYCLES = new Set<BillingCycle>(["monthly", "yearly", "one_time", "trial"]);
const VALID_CURRENCIES = new Set<SubscriptionCurrency>(["USD", "EUR", "GBP"]);
const DEFAULT_FX_TO_USD: Record<SubscriptionCurrency, number> = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
};

function assertValidIsoDate(value: string | undefined, field: string): string | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const trimmed = value.trim();
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ISO date for ${field}`);
  }
  return trimmed;
}

function assertNonNegativeFinite(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be a non-negative finite number`);
  }
  return value;
}

export function validateSubscriptionInput(input: SubscriptionInput): SubscriptionRecord {
  if (!PROVIDER_IDS.includes(input.provider)) {
    throw new Error(`Unsupported provider: ${String(input.provider)}`);
  }
  const accountId = input.accountId.trim();
  const accountLabel = input.accountLabel.trim();
  const planName = input.planName.trim();
  if (!accountId || !accountLabel || !planName) {
    throw new Error("accountId, accountLabel, and planName are required");
  }
  if (!VALID_CYCLES.has(input.billingCycle)) {
    throw new Error(`Invalid billingCycle: ${String(input.billingCycle)}`);
  }
  const currency = input.currency ?? "USD";
  if (!VALID_CURRENCIES.has(currency)) {
    throw new Error(`Unsupported currency: ${String(currency)}`);
  }

  const pricePaid = assertNonNegativeFinite(input.pricePaid, "pricePaid");
  const listPrice =
    input.listPrice !== undefined
      ? assertNonNegativeFinite(input.listPrice, "listPrice")
      : undefined;
  const renewalPrice =
    input.renewalPrice !== undefined
      ? assertNonNegativeFinite(input.renewalPrice, "renewalPrice")
      : undefined;
  const fxRateToUsd =
    input.fxRateToUsd !== undefined
      ? input.fxRateToUsd
      : DEFAULT_FX_TO_USD[currency];
  if (!Number.isFinite(fxRateToUsd) || fxRateToUsd <= 0) {
    throw new Error("fxRateToUsd must be a positive finite number");
  }

  const taxVatPercent = assertNonNegativeFinite(input.taxVatPercent ?? 0, "taxVatPercent");
  const discountPercent = assertNonNegativeFinite(
    input.discountPercent ?? 0,
    "discountPercent",
  );
  if (discountPercent > 100) {
    throw new Error("discountPercent cannot exceed 100");
  }

  return {
    id: input.id?.trim() || `sub_${randomUUID()}`,
    provider: input.provider,
    accountId,
    accountLabel,
    planName,
    billingCycle: input.billingCycle,
    pricePaid,
    listPrice,
    renewalPrice,
    currency,
    fxRateToUsd,
    fxRateDate: assertValidIsoDate(input.fxRateDate, "fxRateDate"),
    taxVatPercent,
    discountPercent,
    activatedAt: assertValidIsoDate(input.activatedAt, "activatedAt"),
    renewsAt: assertValidIsoDate(input.renewsAt, "renewsAt"),
    expiresAt: assertValidIsoDate(input.expiresAt, "expiresAt"),
    autoRenew: input.autoRenew ?? true,
    isTrial: input.isTrial ?? input.billingCycle === "trial",
    trialEndsAt: assertValidIsoDate(input.trialEndsAt, "trialEndsAt"),
    sharedPoolGroup: input.sharedPoolGroup?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    updatedAt: new Date().toISOString(),
  };
}

function rowToSubscription(r: Record<string, unknown>): SubscriptionRecord {
  return {
    id: String(r.id),
    provider: r.provider as ProviderId,
    accountId: String(r.account_id),
    accountLabel: String(r.account_label),
    planName: String(r.plan_name),
    billingCycle: r.billing_cycle as BillingCycle,
    pricePaid: Number(r.price_paid ?? 0),
    listPrice:
      r.list_price !== null && r.list_price !== undefined
        ? Number(r.list_price)
        : undefined,
    renewalPrice:
      r.renewal_price !== null && r.renewal_price !== undefined
        ? Number(r.renewal_price)
        : undefined,
    currency: (String(r.currency || "USD") as SubscriptionCurrency),
    fxRateToUsd: Number(r.fx_rate_to_usd ?? 1),
    fxRateDate: r.fx_rate_date ? String(r.fx_rate_date) : undefined,
    taxVatPercent: Number(r.tax_vat_percent ?? 0),
    discountPercent: Number(r.discount_percent ?? 0),
    activatedAt: r.activated_at ? String(r.activated_at) : undefined,
    renewsAt: r.renews_at ? String(r.renews_at) : undefined,
    expiresAt: r.expires_at ? String(r.expires_at) : undefined,
    autoRenew: Number(r.auto_renew ?? 1) === 1,
    isTrial: Number(r.is_trial ?? 0) === 1,
    trialEndsAt: r.trial_ends_at ? String(r.trial_ends_at) : undefined,
    sharedPoolGroup: r.shared_pool_group ? String(r.shared_pool_group) : undefined,
    notes: r.notes ? String(r.notes) : undefined,
    updatedAt: String(r.updated_at),
  };
}

export async function listSubscriptions(): Promise<SubscriptionRecord[]> {
  const dbPath = await ensureSharedSqliteDb();
  const out = await runSqlite(
    dbPath,
    "SELECT * FROM subscriptions ORDER BY provider ASC, account_label ASC;",
    true,
  );
  const rows = (out.trim() ? JSON.parse(out) : []) as Array<Record<string, unknown>>;
  return rows.map(rowToSubscription);
}

export async function getSubscriptionById(
  id: string,
): Promise<SubscriptionRecord | undefined> {
  const dbPath = await ensureSharedSqliteDb();
  const out = await runSqlite(
    dbPath,
    `SELECT * FROM subscriptions WHERE id = ${sqlString(id)} LIMIT 1;`,
    true,
  );
  const rows = (out.trim() ? JSON.parse(out) : []) as Array<Record<string, unknown>>;
  return rows[0] ? rowToSubscription(rows[0]) : undefined;
}

export async function upsertSubscription(
  input: SubscriptionInput,
): Promise<SubscriptionRecord> {
  const dbPath = await ensureSharedSqliteDb();
  const record = validateSubscriptionInput(input);

  await runSqlite(
    dbPath,
    `INSERT INTO subscriptions (
      id, provider, account_id, account_label, plan_name, billing_cycle,
      price_paid, list_price, renewal_price, currency, fx_rate_to_usd, fx_rate_date,
      tax_vat_percent, discount_percent, activated_at, renews_at, expires_at,
      auto_renew, is_trial, trial_ends_at, shared_pool_group, notes, updated_at
    ) VALUES (
      ${sqlString(record.id)}, ${sqlString(record.provider)}, ${sqlString(record.accountId)},
      ${sqlString(record.accountLabel)}, ${sqlString(record.planName)}, ${sqlString(record.billingCycle)},
      ${record.pricePaid}, ${sqlNullableNumber(record.listPrice)}, ${sqlNullableNumber(record.renewalPrice)}, ${sqlString(record.currency)},
      ${record.fxRateToUsd}, ${sqlNullableString(record.fxRateDate)},
      ${record.taxVatPercent}, ${record.discountPercent},
      ${sqlNullableString(record.activatedAt)}, ${sqlNullableString(record.renewsAt)},
      ${sqlNullableString(record.expiresAt)}, ${record.autoRenew ? 1 : 0},
      ${record.isTrial ? 1 : 0}, ${sqlNullableString(record.trialEndsAt)},
      ${sqlNullableString(record.sharedPoolGroup)}, ${sqlNullableString(record.notes)},
      ${sqlString(record.updatedAt)}
    )
    ON CONFLICT(provider, account_id) DO UPDATE SET
      account_label = excluded.account_label,
      plan_name = excluded.plan_name,
      billing_cycle = excluded.billing_cycle,
      price_paid = excluded.price_paid,
      list_price = excluded.list_price,
      renewal_price = excluded.renewal_price,
      currency = excluded.currency,
      fx_rate_to_usd = excluded.fx_rate_to_usd,
      fx_rate_date = excluded.fx_rate_date,
      tax_vat_percent = excluded.tax_vat_percent,
      discount_percent = excluded.discount_percent,
      activated_at = excluded.activated_at,
      renews_at = excluded.renews_at,
      expires_at = excluded.expires_at,
      auto_renew = excluded.auto_renew,
      is_trial = excluded.is_trial,
      trial_ends_at = excluded.trial_ends_at,
      shared_pool_group = excluded.shared_pool_group,
      notes = excluded.notes,
      updated_at = excluded.updated_at;`,
  );

  const saved = await runSqlite(
    dbPath,
    `SELECT * FROM subscriptions WHERE provider = ${sqlString(record.provider)} AND account_id = ${sqlString(record.accountId)} LIMIT 1;`,
    true,
  );
  const rows = (saved.trim() ? JSON.parse(saved) : []) as Array<Record<string, unknown>>;
  return rows[0] ? rowToSubscription(rows[0]) : record;
}

export async function deleteSubscription(id: string): Promise<boolean> {
  const dbPath = await ensureSharedSqliteDb();
  const existing = await getSubscriptionById(id);
  if (!existing) return false;
  await runSqlite(
    dbPath,
    `BEGIN;
     DELETE FROM subscription_payments WHERE subscription_id = ${sqlString(id)};
     DELETE FROM subscriptions WHERE id = ${sqlString(id)};
     COMMIT;`,
  );
  return true;
}

export async function recordPayment(
  input: PaymentInput,
): Promise<SubscriptionPayment> {
  const dbPath = await ensureSharedSqliteDb();
  const sub = await getSubscriptionById(input.subscriptionId);
  if (!sub) {
    throw new Error(`Subscription not found: ${input.subscriptionId}`);
  }
  const paidAt = assertValidIsoDate(input.paidAt, "paidAt");
  if (!paidAt) throw new Error("paidAt is required");
  const amount = assertNonNegativeFinite(input.amount, "amount");
  const currency = input.currency ?? sub.currency;
  if (!VALID_CURRENCIES.has(currency)) {
    throw new Error(`Unsupported currency: ${String(currency)}`);
  }
  const fx = input.fxRateToUsd ?? (currency === sub.currency ? sub.fxRateToUsd : DEFAULT_FX_TO_USD[currency]);
  if (!Number.isFinite(fx) || fx <= 0) {
    throw new Error("fxRateToUsd must be positive");
  }
  const payment: SubscriptionPayment = {
    id: `pay_${randomUUID()}`,
    subscriptionId: sub.id,
    paidAt,
    amount,
    currency,
    amountUsd: Number((amount * fx).toFixed(4)),
    periodStart: assertValidIsoDate(input.periodStart, "periodStart"),
    periodEnd: assertValidIsoDate(input.periodEnd, "periodEnd"),
    source: input.source ?? "manual",
  };

  await runSqlite(
    dbPath,
    `INSERT INTO subscription_payments (
      id, subscription_id, paid_at, amount, currency, amount_usd, period_start, period_end, source
    ) VALUES (
      ${sqlString(payment.id)}, ${sqlString(payment.subscriptionId)}, ${sqlString(payment.paidAt)},
      ${payment.amount}, ${sqlString(payment.currency)}, ${payment.amountUsd},
      ${sqlNullableString(payment.periodStart)}, ${sqlNullableString(payment.periodEnd)},
      ${sqlString(payment.source)}
    );`,
  );
  return payment;
}

export async function listPayments(
  subscriptionId?: string,
): Promise<SubscriptionPayment[]> {
  const dbPath = await ensureSharedSqliteDb();
  const where = subscriptionId
    ? `WHERE subscription_id = ${sqlString(subscriptionId)}`
    : "";
  const out = await runSqlite(
    dbPath,
    `SELECT * FROM subscription_payments ${where} ORDER BY paid_at DESC;`,
    true,
  );
  const rows = (out.trim() ? JSON.parse(out) : []) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    subscriptionId: String(r.subscription_id),
    paidAt: String(r.paid_at),
    amount: Number(r.amount ?? 0),
    currency: String(r.currency || "USD") as SubscriptionCurrency,
    amountUsd: Number(r.amount_usd ?? 0),
    periodStart: r.period_start ? String(r.period_start) : undefined,
    periodEnd: r.period_end ? String(r.period_end) : undefined,
    source: (String(r.source || "manual") as "manual" | "provider_sync"),
  }));
}
