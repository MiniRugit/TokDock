import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import { numberOrUndefined, type ProviderSnapshot, type UsageWindow } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const MODELS_URL = "https://api.openai.com/v1/models";
const COSTS_URL = "https://api.openai.com/v1/organization/costs";
const USAGE_URL = "https://api.openai.com/v1/organization/usage/completions";

interface OpenAIModelsResponse {
  data?: Array<{ id: string }>;
}

export interface OpenAICostsResponse {
  data?: Array<{
    results?: Array<{
      amount?: {
        value?: number;
        currency?: string;
      };
    }>;
  }>;
}

export interface OpenAIUsageResponse {
  data?: Array<{
    results?: Array<{
      input_tokens?: number;
      output_tokens?: number;
      num_model_requests?: number;
    }>;
  }>;
}

export function parseOpenAICostsAndUsage(
  costs?: OpenAICostsResponse,
  usage?: OpenAIUsageResponse,
): UsageWindow[] {
  const windows: UsageWindow[] = [];

  if (costs?.data) {
    let totalUsd = 0;
    for (const bucket of costs.data) {
      for (const result of bucket.results ?? []) {
        const val = numberOrUndefined(result.amount?.value);
        if (val !== undefined) totalUsd += val;
      }
    }
    windows.push({
      id: "costs-30d",
      label: "Organization spend (30d)",
      kind: "monthly",
      used: Math.round(totalUsd * 10000) / 10000,
      unit: "usd",
      quality: "reported",
      confidence: "high",
      source: "api.openai.com/v1/organization/costs",
    });
  }

  if (usage?.data) {
    let totalTokens = 0;
    let totalRequests = 0;
    for (const bucket of usage.data) {
      for (const result of bucket.results ?? []) {
        totalTokens +=
          (numberOrUndefined(result.input_tokens) ?? 0) +
          (numberOrUndefined(result.output_tokens) ?? 0);
        totalRequests += numberOrUndefined(result.num_model_requests) ?? 0;
      }
    }
    windows.push({
      id: "tokens-30d",
      label: "Completions tokens (30d)",
      kind: "monthly",
      used: totalTokens,
      unit: "tokens",
      quality: "reported",
      confidence: "high",
      source: "api.openai.com/v1/organization/usage/completions",
      note: totalRequests > 0 ? `${totalRequests} requests` : undefined,
    });
  }

  return windows;
}

async function fetchSingleOpenAI(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  const headers = {
    Authorization: `Bearer ${account.secret}`,
    "User-Agent": "tokenscope/0.1",
  };

  try {
    const isAdmin =
      account.role === "management" ||
      account.secret.startsWith("sk-admin-");

    if (isAdmin) {
      const startTime = Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60;
      const [costs, usage] = await Promise.all([
        fetchJson<OpenAICostsResponse>(
          `${COSTS_URL}?start_time=${startTime}&limit=31`,
          { headers },
        ),
        fetchJson<OpenAIUsageResponse>(
          `${USAGE_URL}?start_time=${startTime}&limit=31`,
          { headers },
        ).catch(() => undefined),
      ]);
      const windows = parseOpenAICostsAndUsage(costs, usage);
      return {
        provider: "openai",
        category: "api_quota",
        account: {
          id: account.id,
          label: account.label,
          plan: "Admin API",
        },
        fetchedAt: new Date().toISOString(),
        status: windows.length > 0 ? "ok" : "unavailable",
        windows,
        raw: {
          source: COSTS_URL,
          credential_source: account.source,
          role: "management",
        },
      };
    }

    const models = await fetchJson<OpenAIModelsResponse>(MODELS_URL, { headers });
    const count = Array.isArray(models.data) ? models.data.length : 0;

    return {
      provider: "openai",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
        plan: "Standard key",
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
          source: "api.openai.com/v1/models",
          note: "Standard OpenAI API keys do not expose billing/usage; add an Organization Admin key (management role) in /keys for 30d costs.",
        },
      ],
      raw: {
        source: MODELS_URL,
        credential_source: account.source,
        models_count: count,
      },
    };
  } catch (error) {
    return snapshotFromError("openai", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchOpenAiApiSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "openai",
    envVars: [
      { name: "OPENAI_ADMIN_KEY", role: "management", label: "OPENAI_ADMIN_KEY" },
      { name: "OPENAI_API_KEY", role: "api", label: "OPENAI_API_KEY" },
    ],
    roles: ["management", "api"],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "openai",
        "OpenAI API key not found; set OPENAI_API_KEY / OPENAI_ADMIN_KEY or add an OpenAI key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleOpenAI));
  return [...results, ...errors];
}
