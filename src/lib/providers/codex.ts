import {
  readCodexCredentials,
  type CodexCredentials,
} from "./credentials/codex";
import { fetchJson } from "./http";
import {
  clampPercent,
  epochToIso,
  numberOrUndefined,
  toNumber,
  type ProviderSnapshot,
  type UsageWindow,
  type UsageWindowKind,
} from "./types";

const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

interface CodexWindowInfo {
  used_percent?: number | null;
  remaining_percent?: number | null;
  limit_window_seconds?: number;
  window_minutes?: number;
  reset_at?: number;
  resets_at?: number;
  reset_after_seconds?: number;
}

interface CodexLimitDetails {
  allowed?: boolean;
  limit_reached?: boolean;
  primary_window?: CodexWindowInfo;
  secondary_window?: CodexWindowInfo;
  primary?: CodexWindowInfo;
  secondary?: CodexWindowInfo;
}

interface CodexAdditionalLimit {
  limit_name?: string;
  metered_feature?: string;
  rate_limit?: CodexLimitDetails;
}

interface CodexCredits {
  has_credits?: boolean;
  hasCredits?: boolean;
  unlimited?: boolean;
  balance?: number | string | null;
}

interface CodexPayload {
  user_id?: string;
  account_id?: string;
  email?: string;
  plan_type?: string;
  rate_limit?: CodexLimitDetails;
  code_review_rate_limit?: CodexLimitDetails;
  additional_rate_limits?: CodexAdditionalLimit[];
  credits?: CodexCredits;
  rate_limit_status?: {
    plan_type?: string;
    rate_limit?: CodexLimitDetails;
    code_review_rate_limit?: CodexLimitDetails;
    additional_rate_limits?: CodexAdditionalLimit[];
    credits?: CodexCredits;
  };
}

interface WindowOptions {
  id: string;
  fallbackLabel: string;
  fallbackKind: UsageWindowKind;
  forceKind?: UsageWindowKind;
  labelPrefix?: string;
}

function kindFromSeconds(
  seconds: number | undefined,
  fallback: UsageWindowKind,
): UsageWindowKind {
  if (seconds === undefined || seconds <= 0) {
    return fallback;
  }

  if (seconds <= 6 * 60 * 60) {
    return "session_5h";
  }

  if (seconds <= 8 * 24 * 60 * 60) {
    return "weekly";
  }

  if (seconds <= 32 * 24 * 60 * 60) {
    return "monthly";
  }

  return fallback;
}

function labelForKind(kind: UsageWindowKind, fallback: string): string {
  switch (kind) {
    case "session_5h":
      return "5h";
    case "weekly":
      return "Weekly";
    case "monthly":
      return "Monthly";
    case "review":
      return "Review";
    case "credits":
      return "Credits";
    case "balance":
      return "Balance";
    default:
      return fallback;
  }
}

function durationLabel(seconds: number | undefined, fallback: string): string {
  return labelForKind(kindFromSeconds(seconds, "custom"), fallback);
}

function windowFromInfo(
  info: CodexWindowInfo | undefined,
  options: WindowOptions,
): UsageWindow | undefined {
  if (!info) {
    return undefined;
  }

  const limitSeconds = numberOrUndefined(info.limit_window_seconds);
  const windowMinutes = numberOrUndefined(info.window_minutes);
  const seconds =
    limitSeconds ?? (windowMinutes !== undefined ? windowMinutes * 60 : undefined);
  const kind =
    options.forceKind ?? kindFromSeconds(seconds, options.fallbackKind);
  const used = numberOrUndefined(info.used_percent);
  const remaining = numberOrUndefined(info.remaining_percent);
  const usedPercent =
    used ?? (remaining !== undefined ? clampPercent(100 - remaining) : undefined);
  const resetAt = numberOrUndefined(info.reset_at);
  const resetsAtEpoch = numberOrUndefined(info.resets_at);
  const resetAfter = numberOrUndefined(info.reset_after_seconds);
  const resetsAt =
    epochToIso(resetAt ?? resetsAtEpoch) ??
    (resetAfter !== undefined
      ? new Date(Date.now() + resetAfter * 1000).toISOString()
      : undefined);

  return {
    id: options.id,
    label: `${options.labelPrefix ?? ""}${labelForKind(kind, options.fallbackLabel)}`,
    kind,
    usedPercent,
    remainingPercent:
      usedPercent !== undefined ? clampPercent(100 - usedPercent) : undefined,
    unit: usedPercent !== undefined ? "percent" : undefined,
    resetsAt,
    limitWindowSeconds: seconds,
  };
}

function reviewWindow(
  info: CodexWindowInfo | undefined,
  id: string,
): UsageWindow | undefined {
  const window = windowFromInfo(info, {
    id,
    fallbackLabel: "5h",
    fallbackKind: "review",
    forceKind: "review",
  });

  if (!window) {
    return undefined;
  }

  window.label = `Code review · ${durationLabel(window.limitWindowSeconds, "5h")}`;

  return window;
}

function creditsWindow(credits: CodexCredits | undefined): UsageWindow | undefined {
  if (!credits) {
    return undefined;
  }

  const unlimited = credits.unlimited === true;
  const hasCredits =
    credits.has_credits === true || credits.hasCredits === true || unlimited;

  if (!hasCredits) {
    return undefined;
  }

  if (unlimited) {
    return {
      id: "credits",
      label: "Credits",
      kind: "credits",
      unit: "credits",
      note: "Unlimited",
    };
  }

  const balance = toNumber(credits.balance);

  if (balance !== undefined) {
    return {
      id: "credits",
      label: "Credits",
      kind: "credits",
      unit: "credits",
      remaining: balance,
    };
  }

  return {
    id: "credits",
    label: "Credits",
    kind: "credits",
    unit: "credits",
    note: "Available",
  };
}

export async function fetchCodexSnapshot(): Promise<ProviderSnapshot> {
  const credentials = await readCodexCredentials();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${credentials.accessToken}`,
    "User-Agent": "codex-cli",
  };

  if (credentials.accountId) {
    headers["ChatGPT-Account-Id"] = credentials.accountId;
  }

  const payload = await fetchJson<CodexPayload>(CODEX_USAGE_URL, { headers });

  return normalizeCodexPayload(payload, credentials);
}

export function normalizeCodexPayload(
  payload: CodexPayload,
  credentials: Pick<CodexCredentials, "accountId" | "email" | "name">,
): ProviderSnapshot {
  const statusPayload = payload.rate_limit_status;
  const rateLimit = payload.rate_limit ?? statusPayload?.rate_limit;
  const codeReview =
    payload.code_review_rate_limit ?? statusPayload?.code_review_rate_limit;
  const additional =
    payload.additional_rate_limits ??
    statusPayload?.additional_rate_limits ??
    [];
  const credits = payload.credits ?? statusPayload?.credits;
  const plan = payload.plan_type ?? statusPayload?.plan_type;
  const windows: UsageWindow[] = [];

  const primary = windowFromInfo(
    rateLimit?.primary_window ?? rateLimit?.primary,
    {
      id: "rate-limit-primary",
      fallbackLabel: "5h",
      fallbackKind: "session_5h",
    },
  );

  if (primary) {
    windows.push(primary);
  }

  const secondary = windowFromInfo(
    rateLimit?.secondary_window ?? rateLimit?.secondary,
    {
      id: "rate-limit-secondary",
      fallbackLabel: "Weekly",
      fallbackKind: "weekly",
    },
  );

  if (secondary) {
    windows.push(secondary);
  }

  const reviewPrimary = reviewWindow(
    codeReview?.primary_window ?? codeReview?.primary,
    "review-primary",
  );

  if (reviewPrimary) {
    windows.push(reviewPrimary);
  }

  const reviewSecondary = reviewWindow(
    codeReview?.secondary_window ?? codeReview?.secondary,
    "review-secondary",
  );

  if (reviewSecondary) {
    windows.push(reviewSecondary);
  }

  additional.forEach((extra, index) => {
    const name =
      extra.limit_name?.trim() ||
      extra.metered_feature?.trim() ||
      `Additional limit ${index + 1}`;
    const id = `additional-${index}`;
    const primaryWindow = windowFromInfo(
      extra.rate_limit?.primary_window ?? extra.rate_limit?.primary,
      {
        id: `${id}-primary`,
        fallbackLabel: name,
        fallbackKind: "custom",
        forceKind: "custom",
      },
    );

    if (primaryWindow) {
      primaryWindow.label = name;
      windows.push(primaryWindow);
    }

    const secondaryWindow = windowFromInfo(
      extra.rate_limit?.secondary_window ?? extra.rate_limit?.secondary,
      {
        id: `${id}-secondary`,
        fallbackLabel: name,
        fallbackKind: "custom",
        forceKind: "custom",
      },
    );

    if (secondaryWindow) {
      secondaryWindow.label = `${name} · ${durationLabel(
        secondaryWindow.limitWindowSeconds,
        "Weekly",
      )}`;
      windows.push(secondaryWindow);
    }
  });

  const creditsUsage = creditsWindow(credits);

  if (creditsUsage) {
    windows.push(creditsUsage);
  }

  const accountId =
    payload.account_id?.trim() || credentials.accountId || "codex-default";
  const email = credentials.email ?? payload.email?.trim() ?? undefined;
  const account = {
    id: accountId,
    label: credentials.name?.trim() || email || "Codex",
    email,
    plan: plan?.trim() || undefined,
  };
  const base = {
    provider: "codex" as const,
    account,
    fetchedAt: new Date().toISOString(),
    windows,
    raw: {
      plan_type: plan ?? null,
      account_id: accountId,
      email: email ?? null,
      source: "chatgpt.com/backend-api/wham/usage",
    },
  };

  if (windows.length === 0) {
    return {
      ...base,
      status: "unavailable",
      message: "Codex returned no quota windows",
    };
  }

  return { ...base, status: "ok" };
}
