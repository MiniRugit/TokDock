import {
  parseCopilotQuotaWindows,
  type CopilotUserResponse,
} from "@/lib/providers/copilot";
import { errorMessage, keyRequest } from "../http";
import type {
  KeyUsageResult,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

const COPILOT_URL = "https://api.github.com/copilot_internal/user";

function auth(secret: string): Record<string, string> {
  return {
    Authorization: `token ${secret}`,
    Accept: "application/vnd.github+json",
  };
}

async function validate(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(COPILOT_URL, { headers: auth(secret) });

  if ([400, 401, 403].includes(response.status)) {
    return { status: "invalid", checkedAt, message: errorMessage(response) };
  }
  if (!response.ok) {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }
  return {
    status: "valid",
    checkedAt,
    message: "GitHub Copilot token is valid",
  };
}

async function usage(secret: string): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(COPILOT_URL, { headers: auth(secret) });
  if (!response.ok) {
    throw new Error(errorMessage(response));
  }

  const windows = parseCopilotQuotaWindows(
    (response.data ?? {}) as CopilotUserResponse,
  ).map((w) => ({
    id: w.id,
    label: w.label,
    kind: "monthly" as const,
    used: w.used,
    limit: w.limit,
    remaining: w.remaining,
    usedPercent: w.usedPercent,
    remainingPercent: w.remainingPercent,
    unit: w.unit === "requests" ? ("requests" as const) : ("percent" as const),
    resetsAt: w.resetsAt,
    note: w.note,
  }));

  return {
    quality: "reported",
    source: COPILOT_URL,
    checkedAt,
    windows,
  };
}

export const copilotAdapter: ProviderKeyAdapter = {
  provider: "copilot",
  name: "GitHub Copilot",
  capabilities: {
    create: false,
    revoke: false,
    rotate: false,
    validate: true,
    usage: true,
    usageQuality: "reported",
  },
  validate,
  usage,
};
