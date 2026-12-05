import {
  exchangeGrokBotApiKey,
  fetchGrokBotEmail,
  fetchGrokBotStatus,
  grokBotFlags,
  grokBotPlan,
  grokBotReset,
  grokBotUsagePercent,
} from "@/lib/providers/grok-bot-api";
import { ProviderError } from "@/lib/providers/types";
import type {
  KeyUsageResult,
  KeyUsageWindow,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

function invalidStatus(error: unknown): KeyValidationResult {
  const checkedAt = new Date().toISOString();

  if (error instanceof ProviderError && error.status === "auth_expired") {
    return {
      status: "invalid",
      checkedAt,
      message: "Cursor rejected this API key for Grok Bot usage",
    };
  }

  return {
    status: "error",
    checkedAt,
    message: error instanceof Error ? error.message : "Grok Bot request failed",
  };
}

async function validate(secret: string): Promise<KeyValidationResult> {
  try {
    const accessToken = await exchangeGrokBotApiKey(secret);
    const status = await fetchGrokBotStatus(accessToken);
    const email = await fetchGrokBotEmail(accessToken);
    const percent = grokBotUsagePercent(status);

    return {
      status: "valid",
      checkedAt: new Date().toISOString(),
      email,
      accountId: email,
      message:
        percent === undefined
          ? "Grok Bot API key is valid (no included-usage window reported)"
          : `Grok Bot API key is valid${grokBotPlan(status) ? ` for ${grokBotPlan(status)}` : ""}`,
    };
  } catch (error) {
    return invalidStatus(error);
  }
}

async function usage(secret: string): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const accessToken = await exchangeGrokBotApiKey(secret);
  const status = await fetchGrokBotStatus(accessToken);
  const flags = grokBotFlags(status);
  const percent = grokBotUsagePercent(status);
  const windows: KeyUsageWindow[] = [];

  if (
    !flags.pooled &&
    percent !== undefined &&
    flags.includedLimitZero !== true &&
    flags.hasNonZeroIncludedLimit !== false
  ) {
    const usedPercent = Math.round(percent * 10) / 10;
    windows.push({
      id: "included-usage",
      label: "Included usage",
      kind: "weekly",
      usedPercent,
      remainingPercent: Math.round((100 - percent) * 10) / 10,
      unit: "percent",
      resetsAt: grokBotReset(status),
      note:
        flags.onDemandEnabled === true
          ? "On-demand overage is enabled."
          : undefined,
    });
  }

  return {
    quality: "reported",
    source: "api2.cursor.sh GetSandUsageStatus",
    checkedAt,
    windows,
    note:
      windows.length > 0
        ? undefined
        : flags.pooled
          ? "Usage is pooled into an enterprise allowance."
          : "Grok Bot reported no included-usage window for this key.",
  };
}

export const grokBotAdapter: ProviderKeyAdapter = {
  provider: "grok-bot",
  name: "Grok Bot",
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
