import { readOpenCodeFreeUsage } from "@/lib/providers/opencode/free-db";
import { errorMessage, keyRequest } from "../http";
import type {
  KeyUsageResult,
  KeyUsageWindow,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

const ZEN_MODELS_URL = "https://opencode.ai/zen/v1/models";
const GO_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";

interface GoUsageItem {
  percent?: number;
  resetsAt?: string;
  status?: string;
}

interface GoUsagePayload {
  usage?: {
    rolling?: GoUsageItem;
    weekly?: GoUsageItem;
    monthly?: GoUsageItem;
  };
}

function auth(secret: string): Record<string, string> {
  return { Authorization: `Bearer ${secret}` };
}

function goWindows(payload: GoUsagePayload): KeyUsageWindow[] {
  const definitions = [
    ["rolling", "5h", "custom"],
    ["weekly", "Weekly", "weekly"],
    ["monthly", "Monthly", "monthly"],
  ] as const;

  const windows: KeyUsageWindow[] = [];
  for (const [id, label, kind] of definitions) {
    const item = payload.usage?.[id];
    if (!item || typeof item.percent !== "number") continue;
    const usedPercent = Math.round(item.percent * 10) / 10;
    windows.push({
      id,
      label,
      kind,
      usedPercent,
      remainingPercent: Math.round((100 - item.percent) * 10) / 10,
      unit: "percent",
      resetsAt: item.resetsAt,
      note: item.status && item.status !== "ok" ? `Status: ${item.status}` : undefined,
    });
  }
  return windows;
}

async function validateZen(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(ZEN_MODELS_URL, { headers: auth(secret) });

  if (response.status === 401 || response.status === 403) {
    return { status: "invalid", checkedAt, message: "Zen rejected this key" };
  }
  if (!response.ok) {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }
  return { status: "valid", checkedAt, message: "Zen key is valid" };
}

async function usageZen(): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  try {
    const snapshot = await readOpenCodeFreeUsage();
    const { free } = snapshot.report;
    const windows: KeyUsageWindow[] = [
      {
        id: "free-observed",
        label: "Free requests observed",
        kind: "daily",
        used: free.usedObserved,
        unit: "requests",
        resetsAt: free.window.resetsAt,
        note: "Local OpenCode step-finish rows today (UTC). Lower bound.",
      },
      {
        id: "free-estimated",
        label: "Free remaining (estimated)",
        kind: "daily",
        used: free.usedObserved,
        limit: free.effectiveDailyLimitEstimate,
        remaining: free.remainingEstimate,
        usedPercent: Math.round((100 - free.remainingPercent) * 10) / 10,
        remainingPercent: free.remainingPercent,
        unit: "requests",
        resetsAt: free.window.resetsAt,
        note: `Estimated ${free.effectiveDailyLimitRange.min}-${free.effectiveDailyLimitRange.max}/day. IP-scoped, not key-scoped.`,
      },
    ];
    return {
      quality: "estimated",
      source: "opencode.db + zen-fut estimator",
      checkedAt,
      windows,
      note: "Zen has no public free-usage endpoint. This estimate is derived from the local OpenCode database and is scoped to the public IP.",
    };
  } catch (error) {
    return {
      quality: "unknown",
      source: "opencode.db",
      checkedAt,
      windows: [],
      note:
        error instanceof Error
          ? error.message
          : "OpenCode database is unavailable",
    };
  }
}

async function validateGo(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(GO_USAGE_URL, { headers: auth(secret) });

  if (response.status === 401 || response.status === 403) {
    return { status: "invalid", checkedAt, message: "OpenCode Go rejected this key" };
  }
  if (!response.ok) {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }

  const windows = goWindows(response.data as GoUsagePayload);
  return {
    status: "valid",
    checkedAt,
    message:
      windows.length > 0
        ? "OpenCode Go key is valid"
        : "OpenCode Go key is valid (no usage windows returned)",
  };
}

async function usageGo(secret: string): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(GO_USAGE_URL, { headers: auth(secret) });
  if (!response.ok) throw new Error(errorMessage(response));
  const windows = goWindows(response.data as GoUsagePayload);
  return {
    quality: "reported",
    source: "opencode.ai/zen/go/v1/usage",
    checkedAt,
    windows,
    note:
      windows.length > 0
        ? undefined
        : "The endpoint returned no usage windows for this key.",
  };
}

export const openCodeZenAdapter: ProviderKeyAdapter = {
  provider: "opencode-zen",
  name: "OpenCode Zen",
  capabilities: {
    create: false,
    revoke: false,
    rotate: false,
    validate: true,
    usage: true,
    usageQuality: "estimated",
  },
  validate: (secret) => validateZen(secret),
  usage: () => usageZen(),
};

export const openCodeGoAdapter: ProviderKeyAdapter = {
  provider: "opencode-go",
  name: "OpenCode Go",
  capabilities: {
    create: false,
    revoke: false,
    rotate: false,
    validate: true,
    usage: true,
    usageQuality: "reported",
  },
  validate: (secret) => validateGo(secret),
  usage: (secret) => usageGo(secret),
};
