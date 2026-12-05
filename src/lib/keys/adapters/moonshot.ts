import {
  parseMoonshotBalanceWindows,
  type MoonshotBalanceResponse,
} from "@/lib/providers/moonshot";
import { errorMessage, keyRequest } from "../http";
import type {
  KeyUsageResult,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

const BALANCE_URL = "https://api.moonshot.ai/v1/users/me/balance";

function auth(secret: string): Record<string, string> {
  return { Authorization: `Bearer ${secret}` };
}

async function validate(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(BALANCE_URL, { headers: auth(secret) });

  if ([400, 401, 403].includes(response.status)) {
    return { status: "invalid", checkedAt, message: errorMessage(response) };
  }
  if (!response.ok) {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }
  return { status: "valid", checkedAt, message: "Moonshot key is valid" };
}

async function usage(secret: string): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(BALANCE_URL, { headers: auth(secret) });
  if (!response.ok) {
    throw new Error(errorMessage(response));
  }

  const windows = parseMoonshotBalanceWindows(
    (response.data ?? {}) as MoonshotBalanceResponse,
  ).map((w) => ({
    id: w.id,
    label: w.label,
    kind: "balance" as const,
    remaining: w.remaining,
    unit: "usd" as const,
    note: w.note,
  }));

  return {
    quality: "reported",
    source: BALANCE_URL,
    checkedAt,
    windows,
  };
}

export const moonshotAdapter: ProviderKeyAdapter = {
  provider: "moonshot",
  name: "Moonshot",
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
