import {
  parseDeepSeekBalanceWindows,
  type DeepSeekBalanceResponse,
} from "@/lib/providers/deepseek";
import { errorMessage, keyRequest } from "../http";
import type {
  KeyUsageResult,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

const BALANCE_URL = "https://api.deepseek.com/user/balance";
const MODELS_URL = "https://api.deepseek.com/models";

function auth(secret: string): Record<string, string> {
  return { Authorization: `Bearer ${secret}` };
}

async function validate(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(MODELS_URL, { headers: auth(secret) });

  if ([400, 401, 403].includes(response.status)) {
    return { status: "invalid", checkedAt, message: errorMessage(response) };
  }
  if (!response.ok) {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }
  return { status: "valid", checkedAt, message: "DeepSeek key is valid" };
}

async function usage(secret: string): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(BALANCE_URL, { headers: auth(secret) });
  if (!response.ok) {
    throw new Error(errorMessage(response));
  }

  const windows = parseDeepSeekBalanceWindows(
    (response.data ?? {}) as DeepSeekBalanceResponse,
  ).map((w) => ({
    id: w.id,
    label: w.label,
    kind: "balance" as const,
    remaining: w.remaining,
    unit: w.unit === "usd" ? ("usd" as const) : ("credits" as const),
    note: w.note,
  }));

  return {
    quality: "reported",
    source: BALANCE_URL,
    checkedAt,
    windows,
  };
}

export const deepseekAdapter: ProviderKeyAdapter = {
  provider: "deepseek",
  name: "DeepSeek",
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
