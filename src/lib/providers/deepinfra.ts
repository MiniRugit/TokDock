import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import { toNumber, type ProviderSnapshot, type UsageWindow } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

export const DEEPINFRA_MODELS_URL =
  "https://api.deepinfra.com/v1/openai/models";
export const DEEPINFRA_BALANCE_URL =
  "https://api.deepinfra.com/v1/billing/balance";

export interface DeepInfraBalanceResponse {
  balance?: number | string;
  available_balance?: number | string;
  currency?: string;
}

export function parseDeepInfraBalanceWindows(
  payload: DeepInfraBalanceResponse,
): UsageWindow[] {
  const remaining =
    toNumber(payload.available_balance) ?? toNumber(payload.balance);
  if (remaining === undefined) return [];

  return [
    {
      id: "deepinfra-balance",
      label: "Account balance",
      kind: "balance",
      remaining,
      unit: "usd",
      quality: "reported",
      confidence: "high",
      source: "api.deepinfra.com",
    },
  ];
}

async function fetchSingleDeepInfra(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  const headers = {
    Authorization: `Bearer ${account.secret}`,
    "User-Agent": "tokenscope/0.1",
  };

  try {
    const [modelsRes, balanceRes] = await Promise.allSettled([
      fetchJson<{ data?: Array<{ id?: string }> }>(DEEPINFRA_MODELS_URL, {
        headers,
      }),
      fetchJson<DeepInfraBalanceResponse>(DEEPINFRA_BALANCE_URL, { headers }),
    ]);

    const windows: UsageWindow[] = [];
    if (balanceRes.status === "fulfilled") {
      windows.push(...parseDeepInfraBalanceWindows(balanceRes.value));
    }

    if (modelsRes.status === "fulfilled") {
      const count = Array.isArray(modelsRes.value.data)
        ? modelsRes.value.data.length
        : 0;
      windows.push({
        id: "deepinfra-models",
        label: "Available models",
        kind: "custom",
        used: count,
        unit: "models",
        quality: "reported",
        confidence: "high",
        source: "api.deepinfra.com",
      });
    } else if (windows.length === 0) {
      throw modelsRes.reason;
    }

    return {
      provider: "deepinfra",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
      },
      fetchedAt: new Date().toISOString(),
      status: windows.length > 0 ? "ok" : "unavailable",
      windows,
      raw: {
        source: "api.deepinfra.com",
        credential_source: account.source,
        window_count: windows.length,
      },
    };
  } catch (error) {
    return snapshotFromError("deepinfra", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchDeepInfraSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "deepinfra",
    envVars: [{ name: "DEEPINFRA_API_KEY", role: "api", label: "DEEPINFRA_API_KEY" }],
    roles: ["api"],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "deepinfra",
        "DeepInfra API key not found; set DEEPINFRA_API_KEY or add a DeepInfra key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleDeepInfra));
  return [...results, ...errors];
}
