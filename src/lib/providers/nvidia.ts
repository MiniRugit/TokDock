import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import type { ProviderSnapshot } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const MODELS_URL = "https://integrate.api.nvidia.com/v1/models";

interface NvidiaModelsResponse {
  data?: Array<{ id: string }>;
}

async function fetchSingleNvidia(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  try {
    const payload = await fetchJson<NvidiaModelsResponse>(MODELS_URL, {
      headers: {
        Authorization: `Bearer ${account.secret}`,
        "User-Agent": "tokenscope/0.1",
      },
    });
    const count = Array.isArray(payload.data) ? payload.data.length : 0;

    return {
      provider: "nvidia",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
        plan: "NIM API",
      },
      fetchedAt: new Date().toISOString(),
      status: "ok",
      windows: [
        {
          id: "models",
          label: "Available models",
          kind: "custom",
          used: count,
          unit: "models",
          quality: "reported",
          confidence: "high",
          source: "integrate.api.nvidia.com/v1/models",
          note: "NVIDIA NIM does not expose a public REST endpoint for remaining credits or RPM quota.",
        },
      ],
      raw: {
        source: MODELS_URL,
        credential_source: account.source,
        models_count: count,
      },
    };
  } catch (error) {
    return snapshotFromError("nvidia", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchNvidiaSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "nvidia",
    envVars: [{ name: "NVIDIA_API_KEY", label: "NVIDIA_API_KEY" }],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "nvidia",
        "NVIDIA NIM API key not found; set NVIDIA_API_KEY or add an NVIDIA key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleNvidia));
  return [...results, ...errors];
}
