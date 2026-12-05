import {
  ELEVENLABS_SUBSCRIPTION_URL,
  parseElevenLabsSubscriptionWindows,
  type ElevenLabsSubscriptionResponse,
} from "@/lib/providers/elevenlabs";
import { errorMessage, keyRequest } from "../http";
import type {
  KeyUsageResult,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

function auth(secret: string): Record<string, string> {
  return { "xi-api-key": secret, Accept: "application/json" };
}

async function validate(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(ELEVENLABS_SUBSCRIPTION_URL, {
    headers: auth(secret),
  });
  if ([400, 401, 403].includes(response.status)) {
    return { status: "invalid", checkedAt, message: errorMessage(response) };
  }
  if (!response.ok) {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }
  return { status: "valid", checkedAt, message: "ElevenLabs key is valid" };
}

async function usage(secret: string): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(ELEVENLABS_SUBSCRIPTION_URL, {
    headers: auth(secret),
  });
  if (!response.ok) {
    throw new Error(errorMessage(response));
  }
  const windows = parseElevenLabsSubscriptionWindows(
    (response.data ?? {}) as ElevenLabsSubscriptionResponse,
  ).map((w) => ({
    id: w.id,
    label: w.label,
    kind: "monthly" as const,
    used: w.used,
    limit: w.limit,
    remaining: w.remaining,
    usedPercent: w.usedPercent,
    remainingPercent: w.remainingPercent,
    unit: "credits" as const,
    resetsAt: w.resetsAt,
  }));

  return {
    quality: "reported",
    source: ELEVENLABS_SUBSCRIPTION_URL,
    checkedAt,
    windows,
  };
}

export const elevenlabsAdapter: ProviderKeyAdapter = {
  provider: "elevenlabs",
  name: "ElevenLabs",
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
