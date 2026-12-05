import { createHash } from "node:crypto";

import {
  readOpenRouterCredentials,
  type OpenRouterCredentials,
} from "./credentials/openrouter";
import { fetchJson } from "./http";
import { listStoredKeySecrets } from "./stored-keys";
import {
  clampPercent,
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
  type UsageWindowKind,
} from "./types";
import {
  errorSnapshot,
  notConnectedSnapshot,
  snapshotFromError,
} from "./utils";

const KEY_URL = "https://openrouter.ai/api/v1/key";
const CREDITS_URL = "https://openrouter.ai/api/v1/credits";

interface OpenRouterFreeModelRequests {
  used?: number | null;
  limit?: number | null;
  remaining?: number | null;
}

interface OpenRouterBudget {
  limit_usd?: number | null;
  spend_usd?: number | null;
  remaining_usd?: number | null;
  reset_interval?: string | null;
}

interface OpenRouterKeyData {
  label?: string;
  is_management_key?: boolean;
  is_provisioning_key?: boolean;
  limit?: number | null;
  limit_reset?: string | null;
  limit_remaining?: number | null;
  include_byok_in_limit?: boolean;
  usage?: number;
  usage_daily?: number;
  usage_weekly?: number;
  usage_monthly?: number;
  byok_usage?: number;
  byok_usage_daily?: number;
  byok_usage_weekly?: number;
  byok_usage_monthly?: number;
  is_free_tier?: boolean;
  expires_at?: string | null;
  free_model_daily_requests?: OpenRouterFreeModelRequests;
  rate_limit?: {
    requests?: number;
    interval?: string;
    note?: string;
  };
  budgets?: OpenRouterBudget[];
  effective_budget?: OpenRouterBudget | null;
}

interface OpenRouterKeyResponse {
  data?: OpenRouterKeyData;
}

interface OpenRouterCreditsResponse {
  data?: {
    total_credits?: number;
    total_usage?: number;
  };
}

function spendWindow(
  id: string,
  label: string,
  kind: UsageWindowKind,
  value: number | undefined,
): UsageWindow | undefined {
  if (value === undefined || value <= 0) {
    return undefined;
  }

  return {
    id,
    label,
    kind,
    used: value,
    unit: "usd",
    quality: "reported",
    confidence: "high",
    source: "openrouter.ai/api/v1/key",
  };
}

function freeModelWindow(
  allowance: OpenRouterFreeModelRequests | undefined,
): UsageWindow | undefined {
  if (!allowance) {
    return undefined;
  }

  const used = numberOrUndefined(allowance.used);
  const limit = numberOrUndefined(allowance.limit);
  const reportedRemaining = numberOrUndefined(allowance.remaining);

  if (used === undefined && limit === undefined && reportedRemaining === undefined) {
    return undefined;
  }

  const remaining =
    reportedRemaining ??
    (limit !== undefined && used !== undefined
      ? Math.max(0, limit - used)
      : undefined);
  const usedPercent =
    limit !== undefined && limit > 0 && used !== undefined
      ? clampPercent((used / limit) * 100)
      : undefined;

  return {
    id: "free-model-daily",
    label: "Free models · daily",
    kind: "daily",
    used,
    limit,
    remaining,
    usedPercent,
    remainingPercent:
      usedPercent !== undefined ? clampPercent(100 - usedPercent) : undefined,
    unit: "requests",
    quality: "reported",
    confidence: "high",
    source: "openrouter.ai/api/v1/key",
    note: "Daily free-model request allowance reported by OpenRouter.",
  };
}

function limitWindow(
  data: OpenRouterKeyData,
  usage: number | undefined,
): UsageWindow | undefined {
  const limit = numberOrUndefined(data.limit);
  const remaining = numberOrUndefined(data.limit_remaining);

  if (limit === undefined && remaining === undefined && (usage ?? 0) <= 0) {
    return undefined;
  }

  const used =
    usage ??
    (limit !== undefined && remaining !== undefined
      ? Math.max(0, limit - remaining)
      : undefined);
  const usedPercent =
    limit !== undefined && limit > 0 && used !== undefined
      ? clampPercent((used / limit) * 100)
      : undefined;
  const limitReset = data.limit_reset?.trim();

  return {
    id: "key-limit",
    label: "Key limit",
    kind: "balance",
    used,
    limit,
    remaining,
    usedPercent,
    remainingPercent:
      usedPercent !== undefined ? clampPercent(100 - usedPercent) : undefined,
    unit: "usd",
    quality: "reported",
    confidence: "high",
    source: "openrouter.ai/api/v1/key",
    note: limitReset ? `Limit reset: ${limitReset}` : undefined,
  };
}

function creditsWindow(
  credits: OpenRouterCreditsResponse | undefined,
): UsageWindow | undefined {
  const totalCredits = numberOrUndefined(credits?.data?.total_credits);
  const totalUsage = numberOrUndefined(credits?.data?.total_usage);

  if (totalCredits === undefined && totalUsage === undefined) {
    return undefined;
  }

  const remaining =
    totalCredits !== undefined && totalUsage !== undefined
      ? Math.max(0, totalCredits - totalUsage)
      : undefined;
  const usedPercent =
    totalCredits !== undefined && totalCredits > 0 && totalUsage !== undefined
      ? clampPercent((totalUsage / totalCredits) * 100)
      : undefined;

  if ((totalCredits ?? 0) <= 0 && (totalUsage ?? 0) <= 0) {
    return undefined;
  }

  return {
    id: "account-credits",
    label: "Account credits",
    kind: "credits",
    used: totalUsage,
    limit: totalCredits,
    remaining,
    usedPercent,
    remainingPercent:
      usedPercent !== undefined ? clampPercent(100 - usedPercent) : undefined,
    unit: "usd",
    quality: "reported",
    confidence: "high",
    source: "openrouter.ai/api/v1/credits",
  };
}

export function normalizeOpenRouterPayload(
  keyPayload: OpenRouterKeyResponse,
  creditsPayload: OpenRouterCreditsResponse | undefined,
  credentials: Pick<OpenRouterCredentials, "source">,
  creditsError?: string,
  account?: ProviderSnapshot["account"],
): ProviderSnapshot {
  const data = keyPayload.data ?? {};
  const usage = numberOrUndefined(data.usage);
  const usageDaily = numberOrUndefined(data.usage_daily);
  const usageWeekly = numberOrUndefined(data.usage_weekly);
  const usageMonthly = numberOrUndefined(data.usage_monthly);
  const freeAllowance = data.free_model_daily_requests;
  const freeUsed = numberOrUndefined(freeAllowance?.used);
  const freeLimit = numberOrUndefined(freeAllowance?.limit);
  const freeRemaining = numberOrUndefined(freeAllowance?.remaining);
  const totalCredits = numberOrUndefined(creditsPayload?.data?.total_credits);
  const totalUsage = numberOrUndefined(creditsPayload?.data?.total_usage);
  const isFreeTier = data.is_free_tier === true;
  const isManagementKey = data.is_management_key === true;

  const windows = [
    freeModelWindow(freeAllowance),
    limitWindow(data, usage),
    spendWindow("spend-daily", "Daily spend", "daily", usageDaily),
    spendWindow("spend-weekly", "Weekly spend", "weekly", usageWeekly),
    spendWindow("spend-monthly", "Monthly spend", "monthly", usageMonthly),
    creditsWindow(creditsPayload),
  ].filter((window): window is UsageWindow => window !== undefined);

  const plan = isFreeTier
    ? "Free tier"
    : isManagementKey
      ? "Management key"
      : undefined;
  const base = {
    provider: "openrouter" as const,
    account: {
      id: account?.id ?? "openrouter-local",
      label: account?.label ?? "OpenRouter local",
      email: account?.email,
      plan: plan ?? account?.plan,
    },
    fetchedAt: new Date().toISOString(),
    windows,
    raw: {
      source: "openrouter.ai/api/v1/key",
      credential_source: credentials.source,
      is_free_tier: isFreeTier,
      is_management_key: isManagementKey,
      is_provisioning_key: data.is_provisioning_key === true,
      include_byok_in_limit: data.include_byok_in_limit === true,
      limit: numberOrUndefined(data.limit) ?? null,
      limit_remaining: numberOrUndefined(data.limit_remaining) ?? null,
      limit_reset: data.limit_reset ?? null,
      usage: usage ?? null,
      usage_daily: usageDaily ?? null,
      usage_weekly: usageWeekly ?? null,
      usage_monthly: usageMonthly ?? null,
      byok_usage: numberOrUndefined(data.byok_usage) ?? null,
      byok_usage_daily: numberOrUndefined(data.byok_usage_daily) ?? null,
      byok_usage_weekly: numberOrUndefined(data.byok_usage_weekly) ?? null,
      byok_usage_monthly: numberOrUndefined(data.byok_usage_monthly) ?? null,
      free_model_used: freeUsed ?? null,
      free_model_limit: freeLimit ?? null,
      free_model_remaining: freeRemaining ?? null,
      credits_total: totalCredits ?? null,
      credits_usage: totalUsage ?? null,
      credits_error: creditsError ?? null,
      expires_at: data.expires_at ?? null,
    },
  };

  if (windows.length === 0) {
    return {
      ...base,
      status: "unavailable",
      message: "OpenRouter returned no usage windows",
    };
  }

  return { ...base, status: "ok" };
}

async function fetchOpenRouterAccount(
  apiKey: string,
  source: OpenRouterCredentials["source"],
  account: ProviderSnapshot["account"],
): Promise<ProviderSnapshot> {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "User-Agent": "tokenscope/0.1",
  };
  const keyPayload = await fetchJson<OpenRouterKeyResponse>(KEY_URL, { headers });
  let creditsPayload: OpenRouterCreditsResponse | undefined;
  let creditsError: string | undefined;

  try {
    creditsPayload = await fetchJson<OpenRouterCreditsResponse>(CREDITS_URL, {
      headers,
    });
  } catch (error) {
    creditsError =
      error instanceof Error ? error.message : "Credits request failed";
  }

  return normalizeOpenRouterPayload(
    keyPayload,
    creditsPayload,
    { source },
    creditsError,
    account,
  );
}

function tokenHash(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export async function fetchOpenRouterSnapshots(): Promise<ProviderSnapshot[]> {
  const accounts: Array<{
    secret: string;
    source: OpenRouterCredentials["source"];
    account: ProviderSnapshot["account"];
  }> = [];

  try {
    const credentials = await readOpenRouterCredentials();
    accounts.push({
      secret: credentials.apiKey,
      source: credentials.source,
      account: { id: "openrouter-local", label: "OpenRouter local" },
    });
  } catch {
    // Stored keys can still provide accounts when no local key is present.
  }

  try {
    const stored = await listStoredKeySecrets("openrouter", "api");
    for (const item of stored.items) {
      accounts.push({
        secret: item.secret,
        source: "stored",
        account: {
          id: `openrouter-${item.key.id}`,
          label: item.key.label,
          email: item.key.email,
        },
      });
    }
    for (const failed of stored.errors) {
      accounts.push({
        secret: "",
        source: "stored",
        account: {
          id: `openrouter-${failed.key.id}`,
          label: failed.key.label,
          email: failed.key.email,
        },
      });
    }
  } catch {
    // A missing or malformed local store should not hide the local account.
  }

  const seen = new Set<string>();
  const unique = accounts.filter((account) => {
    if (!account.secret) {
      return true;
    }
    const hash = tokenHash(account.secret);
    if (seen.has(hash)) {
      return false;
    }
    seen.add(hash);
    return true;
  });

  if (unique.length === 0) {
    return [
      notConnectedSnapshot(
        "openrouter",
        "OpenRouter API key not found; set OPENROUTER_API_KEY, sign in with OpenCode, or add a key in API Keys.",
      ),
    ];
  }

  return Promise.all(
    unique.map(async (entry) => {
      if (!entry.secret) {
        return errorSnapshot(
          "openrouter",
          "error",
          "The stored key could not be decrypted with the local master key.",
          entry.account,
        );
      }

      try {
        return await fetchOpenRouterAccount(
          entry.secret,
          entry.source,
          entry.account,
        );
      } catch (error) {
        return snapshotFromError("openrouter", error, entry.account);
      }
    }),
  );
}
