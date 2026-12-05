import {
  readClaudeCredentials,
  type ClaudeCredentials,
} from "./credentials/claude";
import { fetchJson } from "./http";
import {
  clampPercent,
  isoOrUndefined,
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
  type UsageWindowKind,
} from "./types";

const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

interface ClaudeBucket {
  utilization?: number | null;
  resets_at?: string | null;
}

interface ClaudeExtraUsage extends ClaudeBucket {
  is_enabled?: boolean;
  monthly_limit?: number | null;
  used_credits?: number | null;
}

interface ClaudeUsageResponse {
  five_hour?: ClaudeBucket;
  seven_day?: ClaudeBucket;
  seven_day_sonnet?: ClaudeBucket;
  seven_day_opus?: ClaudeBucket;
  seven_day_cowork?: ClaudeBucket;
  seven_day_oauth_apps?: ClaudeBucket;
  extra_usage?: ClaudeExtraUsage | null;
}

function bucketWindow(
  id: string,
  label: string,
  kind: UsageWindowKind,
  bucket: ClaudeBucket | undefined | null,
): UsageWindow | undefined {
  if (!bucket) {
    return undefined;
  }

  const usedPercent = numberOrUndefined(bucket.utilization);

  if (usedPercent === undefined) {
    return undefined;
  }

  return {
    id,
    label,
    kind,
    usedPercent,
    remainingPercent: clampPercent(100 - usedPercent),
    unit: "percent",
    resetsAt: isoOrUndefined(bucket.resets_at),
  };
}

function extraUsageWindow(
  bucket: ClaudeExtraUsage | undefined | null,
): UsageWindow | undefined {
  if (!bucket || bucket.is_enabled === false) {
    return undefined;
  }

  const usedPercent = numberOrUndefined(bucket.utilization);
  const used = numberOrUndefined(bucket.used_credits);
  const limit = numberOrUndefined(bucket.monthly_limit);

  if (usedPercent === undefined && used === undefined && limit === undefined) {
    return undefined;
  }

  return {
    id: "extra-usage",
    label: "Extra usage",
    kind: "credits",
    usedPercent,
    remainingPercent:
      usedPercent !== undefined ? clampPercent(100 - usedPercent) : undefined,
    used,
    limit,
    remaining:
      used !== undefined && limit !== undefined
        ? Math.max(0, limit - used)
        : undefined,
    unit: used !== undefined || limit !== undefined ? "credits" : "percent",
    resetsAt: isoOrUndefined(bucket.resets_at),
  };
}

export async function fetchClaudeSnapshot(): Promise<ProviderSnapshot> {
  const credentials = await readClaudeCredentials();
  const payload = await fetchJson<ClaudeUsageResponse>(CLAUDE_USAGE_URL, {
    headers: {
      Authorization: `Bearer ${credentials.accessToken}`,
      "anthropic-beta": "oauth-2025-04-20",
      "Content-Type": "application/json",
      "User-Agent": "tokenscope/0.1",
    },
  });

  return normalizeClaudePayload(payload, credentials);
}

export function normalizeClaudePayload(
  payload: ClaudeUsageResponse,
  credentials: Pick<ClaudeCredentials, "subscriptionType" | "source">,
): ProviderSnapshot {
  const windows = [
    bucketWindow("five-hour", "5h", "session_5h", payload.five_hour),
    bucketWindow("seven-day", "Weekly", "weekly", payload.seven_day),
    bucketWindow(
      "seven-day-sonnet",
      "Weekly · Sonnet",
      "weekly",
      payload.seven_day_sonnet,
    ),
    bucketWindow(
      "seven-day-opus",
      "Weekly · Opus",
      "weekly",
      payload.seven_day_opus,
    ),
    bucketWindow(
      "seven-day-cowork",
      "Weekly · Cowork",
      "weekly",
      payload.seven_day_cowork,
    ),
    bucketWindow(
      "seven-day-oauth-apps",
      "Weekly · OAuth apps",
      "weekly",
      payload.seven_day_oauth_apps,
    ),
    extraUsageWindow(payload.extra_usage),
  ].filter((window): window is UsageWindow => window !== undefined);

  const plan = credentials.subscriptionType?.trim() || undefined;
  const account = {
    id: "claude-default",
    label: "Claude",
    plan,
  };
  const base = {
    provider: "claude" as const,
    account,
    fetchedAt: new Date().toISOString(),
    windows,
    raw: {
      plan_type: plan ?? null,
      credential_source: credentials.source,
      source: "api.anthropic.com/api/oauth/usage",
    },
  };

  if (windows.length === 0) {
    return {
      ...base,
      status: "unavailable",
      message: "Claude returned no quota windows",
    };
  }

  return { ...base, status: "ok" };
}
