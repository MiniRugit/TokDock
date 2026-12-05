import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import { toNumber, type ProviderSnapshot, type UsageWindow } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const BALANCE_URL = "https://api.deepseek.com/user/balance";
const MODELS_URL = "https://api.deepseek.com/models";

export interface DeepSeekBalanceResponse {
  is_available?: boolean;
  balance_infos?: Array<{
    currency?: string;
    total_balance?: string | number;
    granted_balance?: string | number;
    topped_up_balance?: string | number;
  }>;
}

interface DeepSeekModelsResponse {
  data?: Array<{ id: string }>;
}

export function parseDeepSeekBalanceWindows(
  payload: DeepSeekBalanceResponse,
): UsageWindow[] {
  const infos = Array.isArray(payload.balance_infos)
    ? payload.balance_infos
    : [];
  const windows: UsageWindow[] = [];

  for (const info of infos) {
    const currency = info.currency?.trim() || "USD";
    const total = toNumber(info.total_balance);
    const granted = toNumber(info.granted_balance);
    const toppedUp = toNumber(info.topped_up_balance);
    if (total === undefined) continue;

    const noteParts: string[] = [];
    if (granted !== undefined && granted > 0) {
      noteParts.push(`Granted: ${granted} ${currency}`);
    }
    if (toppedUp !== undefined && toppedUp > 0) {
      noteParts.push(`Topped up: ${toppedUp} ${currency}`);
    }
    if (payload.is_available === false) {
      noteParts.push("Balance exhausted");
    }

    windows.push({
      id: `balance-${currency.toLowerCase()}`,
      label: `Balance (${currency})`,
      kind: "balance",
      remaining: total,
      unit: currency.toUpperCase() === "USD" ? "usd" : "credits",
      quality: "reported",
      confidence: "high",
      source: "api.deepseek.com/user/balance",
      note: noteParts.length > 0 ? noteParts.join(" · ") : undefined,
    });
  }

  return windows;
}

async function fetchSingleDeepSeek(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  const headers = {
    Authorization: `Bearer ${account.secret}`,
    "User-Agent": "tokenscope/0.1",
  };

  try {
    const [balance, models] = await Promise.all([
      fetchJson<DeepSeekBalanceResponse>(BALANCE_URL, { headers }),
      fetchJson<DeepSeekModelsResponse>(MODELS_URL, { headers }).catch(
        () => undefined,
      ),
    ]);
    const windows = parseDeepSeekBalanceWindows(balance);
    if (models?.data && models.data.length > 0) {
      windows.push({
        id: "models",
        label: "Available models",
        kind: "custom",
        used: models.data.length,
        unit: "models",
        quality: "reported",
        confidence: "high",
        source: "api.deepseek.com/models",
      });
    }

    return {
      provider: "deepseek",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
        plan: balance.is_available === false ? "Exhausted" : "API",
      },
      fetchedAt: new Date().toISOString(),
      status: windows.length > 0 ? "ok" : "unavailable",
      windows,
      raw: {
        source: BALANCE_URL,
        credential_source: account.source,
        is_available: balance.is_available ?? null,
        models_count: models?.data?.length ?? 0,
      },
    };
  } catch (error) {
    return snapshotFromError("deepseek", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchDeepSeekSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "deepseek",
    envVars: [{ name: "DEEPSEEK_API_KEY", label: "DEEPSEEK_API_KEY" }],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "deepseek",
        "DeepSeek API key not found; set DEEPSEEK_API_KEY or add a DeepSeek key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleDeepSeek));
  return [...results, ...errors];
}
