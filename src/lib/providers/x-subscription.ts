import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { listOAuthAccountSecrets } from "@/lib/auth/oauth-accounts";
import { readSmallFileNoFollow } from "@/lib/security/fs";
import { fetchJson } from "./http";
import { decodeJwtPayload, isRecord } from "./jwt";
import {
  clampPercent,
  isoOrUndefined,
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";

const GROK_BILLING_CREDITS_URL =
  "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
const GROK_BILLING_URL = "https://cli-chat-proxy.grok.com/v1/billing";
const GROK_SETTINGS_URL = "https://cli-chat-proxy.grok.com/v1/settings";
const GROK_CLIENT_SURFACE = "grok-build";

export interface XSubscriptionProductUsage {
  product: string;
  label: string;
  percent: number;
}

export interface ParsedXSubscriptionBilling {
  unified: boolean;
  weeklyPercentUsed?: number;
  resetsAt?: string;
  prepaidBalanceUsd?: number;
  monthlyCapPercentUsed?: number;
  monthlyCapUsedUsd?: number;
  monthlyCapLimitUsd?: number;
  monthlyResetAt?: string;
  planLabel?: string;
  products: XSubscriptionProductUsage[];
}

function productKey(name: string): string {
  const trimmed = name.trim();
  const stem = trimmed.toUpperCase().startsWith("PRODUCT_")
    ? trimmed.slice(8)
    : trimmed;
  return stem.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

function productLabel(name: string): string | undefined {
  const key = productKey(name);
  const known: Record<string, string> = {
    grokchat: "CHAT",
    grokbot: "BOT",
    grokbuild: "BUILD",
    grokimagine: "IMAGINE",
    grokvoice: "VOICE",
    grokapi: "API",
    api: "API",
    cursor: "CURSOR",
  };
  if (known[key]) return known[key];
  const stem = key.startsWith("grok") && key.length > 4 ? key.slice(4) : key;
  const label = stem.slice(0, 10).toUpperCase();
  return label || undefined;
}

function moneyCents(value: unknown): number | undefined {
  const direct = numberOrUndefined(value);
  if (direct !== undefined) return direct;
  if (isRecord(value)) {
    return (
      numberOrUndefined(value.cents) ??
      numberOrUndefined(value.amountCents) ??
      numberOrUndefined(value.val)
    );
  }
  return undefined;
}

export function parseXSubscriptionBilling(
  creditsBody: unknown,
  monthlyBody?: unknown,
  settingsBody?: unknown,
  nowMs = Date.now(),
): ParsedXSubscriptionBilling {
  const root = isRecord(creditsBody) ? creditsBody : {};
  const config = isRecord(root.config) ? root.config : root;

  const rawProducts: Array<{ product: string; percent: number }> = [];
  if (Array.isArray(config.productUsage)) {
    for (const item of config.productUsage) {
      if (!isRecord(item)) continue;
      const product =
        typeof item.product === "string" ? item.product.trim() : undefined;
      const percent = numberOrUndefined(item.usagePercent);
      if (product && percent !== undefined) {
        rawProducts.push({ product, percent });
      }
    }
  }

  const isUnifiedFlag = config.isUnifiedBillingUser === true;
  const unified =
    isUnifiedFlag &&
    (rawProducts.length === 0 ||
      rawProducts.some((item) => productKey(item.product) !== "grokbuild"));

  const products: XSubscriptionProductUsage[] = unified
    ? rawProducts
        .map((item) => {
          const label = productLabel(item.product);
          return label
            ? {
                product: item.product,
                label,
                percent: clampPercent(item.percent),
              }
            : undefined;
        })
        .filter((item): item is XSubscriptionProductUsage => Boolean(item))
    : [];

  const period = isRecord(config.currentPeriod)
    ? config.currentPeriod
    : undefined;
  const periodStartMs = period?.start
    ? Date.parse(String(period.start))
    : Number.NaN;
  const periodEndMs = period?.end ? Date.parse(String(period.end)) : Number.NaN;
  const inActivePeriod =
    Number.isFinite(periodStartMs) &&
    Number.isFinite(periodEndMs) &&
    periodStartMs <= nowMs &&
    nowMs < periodEndMs;

  const explicitCreditPercent = numberOrUndefined(config.creditUsagePercent);
  const buildFallbackPercent = rawProducts.find(
    (item) => productKey(item.product) === "grokbuild",
  )?.percent;
  const untouchedPool =
    unified &&
    rawProducts.length === 0 &&
    explicitCreditPercent === undefined &&
    inActivePeriod;

  const weeklyPercentUsed =
    explicitCreditPercent !== undefined
      ? clampPercent(explicitCreditPercent)
      : buildFallbackPercent !== undefined
        ? clampPercent(buildFallbackPercent)
        : untouchedPool
          ? 0
          : undefined;

  const resetsAt =
    isoOrUndefined(period?.end) ?? isoOrUndefined(config.billingPeriodEnd);

  const prepaidCents = unified
    ? Math.max(0, Math.round(moneyCents(config.prepaidBalance) ?? 0))
    : undefined;
  const prepaidBalanceUsd =
    prepaidCents !== undefined ? prepaidCents / 100 : undefined;

  let monthlyCapPercentUsed: number | undefined;
  let monthlyCapUsedUsd: number | undefined;
  let monthlyCapLimitUsd: number | undefined;
  let monthlyResetAt: string | undefined;

  if (isRecord(monthlyBody)) {
    const mConfig = isRecord(monthlyBody.config)
      ? monthlyBody.config
      : monthlyBody;
    const limitCents = moneyCents(mConfig.monthlyLimit);
    const usedCents = moneyCents(mConfig.used);
    if (
      limitCents !== undefined &&
      limitCents > 0 &&
      usedCents !== undefined &&
      usedCents >= 0
    ) {
      monthlyCapLimitUsd = Math.round(limitCents) / 100;
      monthlyCapUsedUsd = Math.round(usedCents) / 100;
      monthlyCapPercentUsed = clampPercent((usedCents / limitCents) * 100);
      monthlyResetAt = isoOrUndefined(mConfig.billingPeriodEnd);
    }
  }

  let planLabel: string | undefined;
  if (isRecord(settingsBody)) {
    const tier = settingsBody.subscription_tier_display;
    if (typeof tier === "string" && tier.trim()) {
      planLabel = tier.trim();
    }
  }
  if (!planLabel && unified) {
    planLabel = "The X Subscription";
  }

  return {
    unified,
    weeklyPercentUsed,
    resetsAt,
    prepaidBalanceUsd,
    monthlyCapPercentUsed,
    monthlyCapUsedUsd,
    monthlyCapLimitUsd,
    monthlyResetAt,
    planLabel,
    products,
  };
}

function findBearerInValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      trimmed.startsWith("xai-oauth") ||
      /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}$/.test(trimmed)
    ) {
      return trimmed;
    }
    return undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findBearerInValue(item);
      if (found) return found;
    }
    return undefined;
  }
  if (isRecord(value)) {
    for (const key of ["access_token", "accessToken", "token", "bearer"]) {
      const found = findBearerInValue(value[key]);
      if (found) return found;
    }
    for (const nested of Object.values(value)) {
      const found = findBearerInValue(nested);
      if (found) return found;
    }
  }
  return undefined;
}

interface XSubscriptionCredential {
  id: string;
  label: string;
  email?: string;
  token: string;
  source: string;
}

async function discoverXSubscriptionCredentials(): Promise<
  XSubscriptionCredential[]
> {
  const credentials: XSubscriptionCredential[] = [];
  const seen = new Set<string>();

  const pushUnique = (cred: XSubscriptionCredential) => {
    const fp = createHash("sha256").update(cred.token).digest("hex").slice(0, 16);
    if (seen.has(fp)) return;
    seen.add(fp);
    credentials.push(cred);
  };

  try {
    const oauthAccounts = await listOAuthAccountSecrets("x-subscription");
    for (const account of oauthAccounts) {
      pushUnique({
        id: `x-sub-oauth-${account.id}`,
        label: account.label,
        email: account.email,
        token: account.accessToken,
        source: "oauth-keychain",
      });
    }
  } catch {
    // Ignore missing store
  }

  const grokAuthPath = join(homedir(), ".grok", "auth.json");
  try {
    const raw = await readSmallFileNoFollow(grokAuthPath, 128 * 1024);
    const parsed = JSON.parse(raw) as unknown;
    const token = findBearerInValue(parsed);
    if (token) {
      const jwt = decodeJwtPayload(token);
      const email =
        typeof jwt?.email === "string" && jwt.email.trim()
          ? jwt.email.trim()
          : undefined;
      pushUnique({
        id: "x-sub-grok-cli",
        label: email ?? "Grok CLI (~/.grok/auth.json)",
        email,
        token,
        source: "~/.grok/auth.json",
      });
    }
  } catch {
    // ~/.grok/auth.json not present or unreadable
  }

  return credentials;
}

export async function fetchXSubscriptionSnapshots(): Promise<
  ProviderSnapshot[]
> {
  const credentials = await discoverXSubscriptionCredentials();
  if (credentials.length === 0) {
    return [];
  }

  const settled = await Promise.all(
    credentials.map(async (cred): Promise<ProviderSnapshot | undefined> => {
      const headers = {
        Authorization: `Bearer ${cred.token}`,
        Accept: "application/json",
        "x-grok-client-surface": GROK_CLIENT_SURFACE,
      };

      try {
        const [creditsRes, monthlyRes, settingsRes] = await Promise.allSettled([
          fetchJson<unknown>(GROK_BILLING_CREDITS_URL, { headers }),
          fetchJson<unknown>(GROK_BILLING_URL, { headers }),
          fetchJson<unknown>(GROK_SETTINGS_URL, { headers }),
        ]);

        if (creditsRes.status !== "fulfilled") {
          return undefined;
        }

        const parsed = parseXSubscriptionBilling(
          creditsRes.value,
          monthlyRes.status === "fulfilled" ? monthlyRes.value : undefined,
          settingsRes.status === "fulfilled" ? settingsRes.value : undefined,
        );

        const windows: UsageWindow[] = [];
        if (parsed.weeklyPercentUsed !== undefined) {
          const breakdown =
            parsed.products.length > 0
              ? `Shared pool (${parsed.products.map((p) => `${p.label} ${p.percent}%`).join(", ")})`
              : parsed.unified
                ? "Shared weekly pool across Grok, Cursor, and Grok Bot"
                : undefined;

          windows.push({
            id: parsed.unified ? "x-subscription-weekly" : "grok-weekly",
            label: parsed.unified
              ? "X Subscription weekly pool"
              : "Included weekly credits",
            kind: "weekly",
            usedPercent: parsed.weeklyPercentUsed,
            remainingPercent: clampPercent(100 - parsed.weeklyPercentUsed),
            unit: "percent",
            resetsAt: parsed.resetsAt,
            quality: "reported",
            confidence: "high",
            source: "cli-chat-proxy.grok.com",
            note: breakdown,
          });
        }

        if (parsed.prepaidBalanceUsd !== undefined) {
          windows.push({
            id: "x-subscription-prepaid",
            label: "Prepaid top-up balance",
            kind: "balance",
            remaining: parsed.prepaidBalanceUsd,
            unit: "usd",
            quality: "reported",
            confidence: "high",
            source: "cli-chat-proxy.grok.com",
          });
        }

        if (
          parsed.monthlyCapPercentUsed !== undefined &&
          parsed.monthlyCapUsedUsd !== undefined &&
          parsed.monthlyCapLimitUsd !== undefined
        ) {
          windows.push({
            id: "x-subscription-additional-cap",
            label: "Monthly additional-usage cap",
            kind: "monthly",
            used: parsed.monthlyCapUsedUsd,
            limit: parsed.monthlyCapLimitUsd,
            remaining: Math.max(
              0,
              Math.round((parsed.monthlyCapLimitUsd - parsed.monthlyCapUsedUsd) * 100) / 100,
            ),
            usedPercent: parsed.monthlyCapPercentUsed,
            remainingPercent: clampPercent(100 - parsed.monthlyCapPercentUsed),
            unit: "usd",
            resetsAt: parsed.monthlyResetAt,
            quality: "reported",
            confidence: "high",
            source: "cli-chat-proxy.grok.com",
          });
        }

        if (windows.length === 0) {
          return undefined;
        }

        return {
          provider: "grok",
          category: "subscription",
          account: {
            id: cred.id,
            label: cred.label,
            email: cred.email,
            plan: parsed.planLabel,
          },
          fetchedAt: new Date().toISOString(),
          status: "ok",
          windows,
          raw: {
            source: "cli-chat-proxy.grok.com",
            credential_source: cred.source,
            is_x_subscription: parsed.unified,
            plan: parsed.planLabel ?? null,
            shared_pool_products:
              parsed.products.map((p) => `${p.label}:${p.percent}%`).join(", ") ||
              null,
            prepaid_balance_usd: parsed.prepaidBalanceUsd ?? null,
          },
        };
      } catch {
        return undefined;
      }
    }),
  );

  return settled.filter((item): item is ProviderSnapshot => Boolean(item));
}
