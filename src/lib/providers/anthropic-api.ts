import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import { numberOrUndefined, type ProviderSnapshot, type UsageWindow } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const MODELS_URL = "https://api.anthropic.com/v1/models";
const COST_URL = "https://api.anthropic.com/v1/organizations/cost_report";
const USAGE_URL = "https://api.anthropic.com/v1/organizations/usage_report/messages";

interface AnthropicModelsResponse {
  data?: Array<{ id: string }>;
}

export interface AnthropicCostResponse {
  data?: Array<{
    results?: Array<{
      amount?: string | number;
    }>;
  }>;
}

export interface AnthropicUsageResponse {
  data?: Array<{
    results?: Array<{
      uncached_input_tokens?: number;
      cache_read_input_tokens?: number;
      output_tokens?: number;
    }>;
  }>;
}

export function parseAnthropicAdminReports(
  cost?: AnthropicCostResponse,
  usage?: AnthropicUsageResponse,
): UsageWindow[] {
  const windows: UsageWindow[] = [];

  if (cost?.data) {
    let totalCentsOrUsd = 0;
    for (const bucket of cost.data) {
      for (const item of bucket.results ?? []) {
        const val =
          typeof item.amount === "string"
            ? Number(item.amount)
            : numberOrUndefined(item.amount);
        if (val !== undefined && Number.isFinite(val)) {
          totalCentsOrUsd += val;
        }
      }
    }
    windows.push({
      id: "cost-30d",
      label: "Organization cost (30d)",
      kind: "monthly",
      used: Math.round(totalCentsOrUsd * 10000) / 10000,
      unit: "usd",
      quality: "reported",
      confidence: "high",
      source: "api.anthropic.com/v1/organizations/cost_report",
    });
  }

  if (usage?.data) {
    let totalTokens = 0;
    for (const bucket of usage.data) {
      for (const item of bucket.results ?? []) {
        totalTokens +=
          (numberOrUndefined(item.uncached_input_tokens) ?? 0) +
          (numberOrUndefined(item.cache_read_input_tokens) ?? 0) +
          (numberOrUndefined(item.output_tokens) ?? 0);
      }
    }
    windows.push({
      id: "tokens-30d",
      label: "Messages tokens (30d)",
      kind: "monthly",
      used: totalTokens,
      unit: "tokens",
      quality: "reported",
      confidence: "high",
      source: "api.anthropic.com/v1/organizations/usage_report/messages",
    });
  }

  return windows;
}

async function fetchSingleAnthropic(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  const headers = {
    "x-api-key": account.secret,
    "anthropic-version": "2023-06-01",
    "User-Agent": "tokenscope/0.1",
  };

  try {
    const isAdmin =
      account.role === "management" ||
      account.secret.startsWith("sk-ant-admin-");

    if (isAdmin) {
      const end = new Date().toISOString();
      const start = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const qs = `starting_at=${encodeURIComponent(start)}&ending_at=${encodeURIComponent(end)}`;

      const [cost, usage] = await Promise.all([
        fetchJson<AnthropicCostResponse>(`${COST_URL}?${qs}`, { headers }),
        fetchJson<AnthropicUsageResponse>(`${USAGE_URL}?${qs}`, { headers }).catch(
          () => undefined,
        ),
      ]);
      const windows = parseAnthropicAdminReports(cost, usage);
      return {
        provider: "anthropic",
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
          source: COST_URL,
          credential_source: account.source,
          role: "management",
        },
      };
    }

    const models = await fetchJson<AnthropicModelsResponse>(MODELS_URL, { headers });
    const count = Array.isArray(models.data) ? models.data.length : 0;

    return {
      provider: "anthropic",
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
          source: "api.anthropic.com/v1/models",
          note: "Standard Anthropic API keys only validate models; add an Admin key (sk-ant-admin-..., management role) in /keys for organization cost/usage.",
        },
      ],
      raw: {
        source: MODELS_URL,
        credential_source: account.source,
        models_count: count,
      },
    };
  } catch (error) {
    return snapshotFromError("anthropic", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchAnthropicApiSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "anthropic",
    envVars: [
      { name: "ANTHROPIC_ADMIN_KEY", role: "management", label: "ANTHROPIC_ADMIN_KEY" },
      { name: "ANTHROPIC_API_KEY", role: "api", label: "ANTHROPIC_API_KEY" },
    ],
    roles: ["management", "api"],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "anthropic",
        "Anthropic API key not found; set ANTHROPIC_API_KEY / ANTHROPIC_ADMIN_KEY or add an Anthropic key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleAnthropic));
  return [...results, ...errors];
}
