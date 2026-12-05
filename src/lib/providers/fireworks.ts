import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import { type ProviderSnapshot, type UsageWindow } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

export const FIREWORKS_MODELS_URL =
  "https://api.fireworks.ai/inference/v1/models";

export interface FireworksModelsResponse {
  data?: Array<{ id?: string }>;
}

export function parseFireworksModelsWindows(
  payload: FireworksModelsResponse,
): UsageWindow[] {
  const count = Array.isArray(payload.data) ? payload.data.length : 0;
  return [
    {
      id: "fireworks-models",
      label: "Available models",
      kind: "custom",
      used: count,
      unit: "models",
      quality: "reported",
      confidence: "high",
      source: "api.fireworks.ai",
      note: "Fireworks inference keys validate model access; billing requires account slug permissions.",
    },
  ];
}

async function fetchSingleFireworks(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  try {
    const payload = await fetchJson<FireworksModelsResponse>(
      FIREWORKS_MODELS_URL,
      {
        headers: {
          Authorization: `Bearer ${account.secret}`,
          "User-Agent": "tokenscope/0.1",
        },
      },
    );
    const windows = parseFireworksModelsWindows(payload);
    return {
      provider: "fireworks",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
      },
      fetchedAt: new Date().toISOString(),
      status: "ok",
      windows,
      raw: {
        source: FIREWORKS_MODELS_URL,
        credential_source: account.source,
        models_count: windows[0]?.used ?? 0,
      },
    };
  } catch (error) {
    return snapshotFromError("fireworks", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchFireworksSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "fireworks",
    envVars: [{ name: "FIREWORKS_API_KEY", role: "api", label: "FIREWORKS_API_KEY" }],
    roles: ["api"],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "fireworks",
        "Fireworks API key not found; set FIREWORKS_API_KEY or add a Fireworks key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleFireworks));
  return [...results, ...errors];
}
