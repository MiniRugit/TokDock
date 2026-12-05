import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import {
  clampPercent,
  epochToIso,
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

export const ELEVENLABS_SUBSCRIPTION_URL =
  "https://api.elevenlabs.io/v1/user/subscription";

export interface ElevenLabsSubscriptionResponse {
  tier?: string;
  character_count?: number;
  character_limit?: number;
  next_character_count_reset_unix?: number;
  voice_slots_used?: number;
  voice_limit?: number;
}

export function parseElevenLabsSubscriptionWindows(
  payload: ElevenLabsSubscriptionResponse,
): UsageWindow[] {
  const windows: UsageWindow[] = [];
  const used = numberOrUndefined(payload.character_count);
  const limit = numberOrUndefined(payload.character_limit);

  if (used !== undefined && limit !== undefined && limit > 0) {
    const usedPercent = clampPercent((used / limit) * 100);
    windows.push({
      id: "elevenlabs-characters",
      label: "Character quota",
      kind: "monthly",
      used,
      limit,
      remaining: Math.max(0, limit - used),
      usedPercent,
      remainingPercent: clampPercent(100 - usedPercent),
      unit: "credits",
      resetsAt: epochToIso(payload.next_character_count_reset_unix),
      quality: "reported",
      confidence: "high",
      source: "api.elevenlabs.io",
    });
  }

  return windows;
}

async function fetchSingleElevenLabs(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  try {
    const payload = await fetchJson<ElevenLabsSubscriptionResponse>(
      ELEVENLABS_SUBSCRIPTION_URL,
      {
        headers: {
          "xi-api-key": account.secret,
          Accept: "application/json",
          "User-Agent": "tokenscope/0.1",
        },
      },
    );
    const windows = parseElevenLabsSubscriptionWindows(payload);
    return {
      provider: "elevenlabs",
      category: "subscription",
      account: {
        id: account.id,
        label: account.label,
        plan: payload.tier?.trim() || undefined,
      },
      fetchedAt: new Date().toISOString(),
      status: windows.length > 0 ? "ok" : "unavailable",
      windows,
      raw: {
        source: ELEVENLABS_SUBSCRIPTION_URL,
        credential_source: account.source,
        tier: payload.tier ?? null,
        character_count: payload.character_count ?? null,
        character_limit: payload.character_limit ?? null,
      },
    };
  } catch (error) {
    return snapshotFromError("elevenlabs", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchElevenLabsSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "elevenlabs",
    envVars: [{ name: "ELEVENLABS_API_KEY", role: "api", label: "ELEVENLABS_API_KEY" }],
    roles: ["api"],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "elevenlabs",
        "ElevenLabs API key not found; set ELEVENLABS_API_KEY or add an ElevenLabs key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleElevenLabs));
  return [...results, ...errors];
}
