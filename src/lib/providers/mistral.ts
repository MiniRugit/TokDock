import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import type { ProviderSnapshot } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const MODELS_URL = "https://api.mistral.ai/v1/models";

interface MistralModelsResponse {
  data?: Array<{ id: string }>;
}

async function fetchSingleMistral(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  try {
    const payload = await fetchJson<MistralModelsResponse>(MODELS_URL, {
      headers: {
        Authorization: `Bearer ${account.secret}`,
        "User-Agent": "tokenscope/0.1",
      },
    });
    const count = Array.isArray(payload.data) ? payload.data.length : 0;

    return {
      provider: "mistral",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
        plan: "API",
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
          source: "api.mistral.ai/v1/models",
          note: "Mistral API keys validate models; billing/quota is managed in La Plateforme console.",
        },
      ],
      raw: {
        source: MODELS_URL,
        credential_source: account.source,
        models_count: count,
      },
    };
  } catch (error) {
    return snapshotFromError("mistral", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchMistralSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "mistral",
    envVars: [{ name: "MISTRAL_API_KEY", label: "MISTRAL_API_KEY" }],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "mistral",
        "Mistral API key not found; set MISTRAL_API_KEY or add a Mistral key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleMistral));
  return [...results, ...errors];
}
