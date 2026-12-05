import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import type { ProviderSnapshot } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models";

interface GoogleModelsResponse {
  models?: Array<{ name: string }>;
}

async function fetchSingleGoogleAiStudio(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  try {
    const payload = await fetchJson<GoogleModelsResponse>(MODELS_URL, {
      headers: {
        "x-goog-api-key": account.secret,
        "User-Agent": "tokenscope/0.1",
      },
    });
    const count = Array.isArray(payload.models) ? payload.models.length : 0;

    return {
      provider: "google-ai-studio",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
        plan: "AI Studio API",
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
          source: "generativelanguage.googleapis.com",
          note: "Google AI Studio does not expose a public quota/usage endpoint for API keys; usage is tracked in Google AI Studio console.",
        },
      ],
      raw: {
        source: MODELS_URL,
        credential_source: account.source,
        models_count: count,
      },
    };
  } catch (error) {
    return snapshotFromError("google-ai-studio", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchGoogleAiStudioSnapshots(): Promise<
  ProviderSnapshot[]
> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "google-ai-studio",
    envVars: [
      { name: "GEMINI_API_KEY", label: "GEMINI_API_KEY" },
      { name: "GOOGLE_API_KEY", label: "GOOGLE_API_KEY" },
    ],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "google-ai-studio",
        "Google AI Studio API key not found; set GEMINI_API_KEY / GOOGLE_API_KEY or add a Google AI Studio key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleGoogleAiStudio));
  return [...results, ...errors];
}
