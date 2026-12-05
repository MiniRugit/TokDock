import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import { numberOrUndefined, type ProviderSnapshot, type UsageWindow } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const BALANCE_URL = "https://api.moonshot.ai/v1/users/me/balance";

export interface MoonshotBalanceResponse {
  data?: {
    available_balance?: number;
    voucher_balance?: number;
    cash_balance?: number;
  };
}

export function parseMoonshotBalanceWindows(
  payload: MoonshotBalanceResponse,
): UsageWindow[] {
  const available = numberOrUndefined(payload.data?.available_balance);
  if (available === undefined) return [];

  const cash = numberOrUndefined(payload.data?.cash_balance);
  const voucher = numberOrUndefined(payload.data?.voucher_balance);
  const notes: string[] = [];
  if (cash !== undefined) notes.push(`Cash: $${cash.toFixed(4)}`);
  if (voucher !== undefined && voucher > 0) {
    notes.push(`Voucher: $${voucher.toFixed(4)}`);
  }

  return [
    {
      id: "balance",
      label: "Available balance",
      kind: "balance",
      remaining: available,
      unit: "usd",
      quality: "reported",
      confidence: "high",
      source: "api.moonshot.ai/v1/users/me/balance",
      note: notes.length > 0 ? notes.join(" · ") : undefined,
    },
  ];
}

async function fetchSingleMoonshot(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  try {
    const payload = await fetchJson<MoonshotBalanceResponse>(BALANCE_URL, {
      headers: {
        Authorization: `Bearer ${account.secret}`,
        "User-Agent": "tokenscope/0.1",
      },
    });
    const windows = parseMoonshotBalanceWindows(payload);

    return {
      provider: "moonshot",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
        plan: "API",
      },
      fetchedAt: new Date().toISOString(),
      status: windows.length > 0 ? "ok" : "unavailable",
      windows,
      raw: {
        source: BALANCE_URL,
        credential_source: account.source,
        available_balance: payload.data?.available_balance ?? null,
      },
    };
  } catch (error) {
    return snapshotFromError("moonshot", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchMoonshotSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "moonshot",
    envVars: [{ name: "MOONSHOT_API_KEY", label: "MOONSHOT_API_KEY" }],
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "moonshot",
        "Moonshot API key not found; set MOONSHOT_API_KEY or add a Moonshot key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleMoonshot));
  return [...results, ...errors];
}
