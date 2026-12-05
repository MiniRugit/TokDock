import {
  DEEPINFRA_BALANCE_URL,
  DEEPINFRA_MODELS_URL,
  parseDeepInfraBalanceWindows,
  type DeepInfraBalanceResponse,
} from "@/lib/providers/deepinfra";
import { errorMessage, keyRequest } from "../http";
import type {
  KeyUsageResult,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

function auth(secret: string): Record<string, string> {
  return { Authorization: `Bearer ${secret}` };
}

async function validate(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(DEEPINFRA_MODELS_URL, {
    headers: auth(secret),
  });
  if ([400, 401, 403].includes(response.status)) {
    return { status: "invalid", checkedAt, message: errorMessage(response) };
  }
  if (!response.ok) {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }
  return { status: "valid", checkedAt, message: "DeepInfra key is valid" };
}

async function usage(secret: string): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(DEEPINFRA_BALANCE_URL, {
    headers: auth(secret),
  });
  if (!response.ok) {
    throw new Error(errorMessage(response));
  }
  const windows = parseDeepInfraBalanceWindows(
    (response.data ?? {}) as DeepInfraBalanceResponse,
  ).map((w) => ({
    id: w.id,
    label: w.label,
    kind: "balance" as const,
    remaining: w.remaining,
    unit: "usd" as const,
  }));

  return {
    quality: "reported",
    source: DEEPINFRA_BALANCE_URL,
    checkedAt,
    windows,
  };
}

export const deepinfraAdapter: ProviderKeyAdapter = {
  provider: "deepinfra",
  name: "DeepInfra",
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
