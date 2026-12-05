import { DEFAULT_APINEX_BASE_URL } from "@/lib/providers/credentials/apinex";
import type { ApinexBalanceResponse } from "@/lib/providers/apinex";
import { errorMessage, keyRequest } from "../http";
import type {
  KeyUsageResult,
  KeyUsageWindow,
  KeyValidationResult,
  ProviderKeyAdapter,
  StoredKey,
} from "../types";

function baseUrlFor(key?: StoredKey): string {
  const meta = key?.metadata?.base_url;
  return (
    typeof meta === "string" && meta.trim()
      ? meta.trim()
      : DEFAULT_APINEX_BASE_URL
  ).replace(/\/$/, "");
}

function auth(secret: string): Record<string, string> {
  return { Authorization: `Bearer ${secret}` };
}

async function validate(
  secret: string,
  key?: StoredKey,
): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(`${baseUrlFor(key)}/models`, {
    headers: auth(secret),
  });

  if ([400, 401, 403].includes(response.status)) {
    return {
      status: "invalid",
      checkedAt,
      message: errorMessage(response),
    };
  }
  if (!response.ok) {
    return {
      status: "error",
      checkedAt,
      message: errorMessage(response),
    };
  }

  return {
    status: "valid",
    checkedAt,
    message: "APInex key is valid",
  };
}

async function usage(
  secret: string,
  key?: StoredKey,
): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const base = baseUrlFor(key);
  const response = await keyRequest(`${base}/balance`, {
    headers: auth(secret),
  });
  if (!response.ok) {
    throw new Error(errorMessage(response));
  }

  const data = (response.data ?? {}) as ApinexBalanceResponse;
  const windows: KeyUsageWindow[] = [];

  if (
    typeof data.balance_usd === "number" ||
    typeof data.api_key?.spent_usd === "number"
  ) {
    const notes: string[] = [];
    if (typeof data.reserved_usd === "number") {
      notes.push(`Reserved: $${data.reserved_usd.toFixed(4)}`);
    }
    if (typeof data.rpm === "number") {
      notes.push(
        data.rpm_plan ? `RPM: ${data.rpm} (${data.rpm_plan})` : `RPM: ${data.rpm}`,
      );
    }

    windows.push({
      id: "balance",
      label: "Balance",
      kind: "balance",
      remaining:
        typeof data.balance_usd === "number" ? data.balance_usd : undefined,
      used:
        typeof data.api_key?.spent_usd === "number"
          ? data.api_key.spent_usd
          : undefined,
      unit: "usd",
      note: notes.length > 0 ? notes.join(" · ") : undefined,
    });
  }

  return {
    quality: "reported",
    source: `${base}/balance`,
    checkedAt,
    windows,
    note:
      windows.length > 0
        ? undefined
        : "APInex returned no balance data for this key.",
  };
}

export const apinexAdapter: ProviderKeyAdapter = {
  provider: "apinex",
  name: "APInex",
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
