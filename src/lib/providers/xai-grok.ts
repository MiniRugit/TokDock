import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import { toNumber, type ProviderSnapshot, type UsageWindow } from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";
import { fetchXSubscriptionSnapshots } from "./x-subscription";

const MODELS_URL = "https://api.x.ai/v1/models";
const MANAGEMENT_BASE = "https://management-api.x.ai";

interface XaiModelsResponse {
  data?: Array<{ id: string }>;
}

export interface XaiPrepaidBalanceResponse {
  total?: {
    val?: string | number;
  };
  remainingBalance?: {
    val?: string | number;
  };
  balance?: number;
  prepaid_balance?: number;
}

export function parseXaiBalanceWindows(
  payload: XaiPrepaidBalanceResponse,
): UsageWindow[] {
  const rawVal =
    toNumber(payload.remainingBalance?.val) ??
    toNumber(payload.total?.val) ??
    toNumber(payload.prepaid_balance) ??
    toNumber(payload.balance);

  if (rawVal === undefined) return [];

  return [
    {
      id: "prepaid-balance",
      label: "Prepaid balance",
      kind: "balance",
      remaining: rawVal,
      unit: "usd",
      quality: "reported",
      confidence: "high",
      source: "management-api.x.ai",
    },
  ];
}

async function fetchSingleXaiGrok(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  const headers = {
    Authorization: `Bearer ${account.secret}`,
    "User-Agent": "tokenscope/0.1",
  };

  try {
    const teamId =
      (typeof account.metadata.team_id === "string" &&
        account.metadata.team_id.trim()) ||
      account.accountId?.trim() ||
      process.env.XAI_TEAM_ID?.trim();

    if (account.role === "management" && teamId) {
      const balance = await fetchJson<XaiPrepaidBalanceResponse>(
        `${MANAGEMENT_BASE}/v1/billing/teams/${encodeURIComponent(teamId)}/prepaid/balance`,
        { headers },
      );
      const windows = parseXaiBalanceWindows(balance);
      return {
        provider: "grok",
        category: "api_quota",
        account: {
          id: account.id,
          label: account.label,
          plan: "Management API",
        },
        fetchedAt: new Date().toISOString(),
        status: windows.length > 0 ? "ok" : "unavailable",
        windows,
        raw: {
          source: MANAGEMENT_BASE,
          credential_source: account.source,
          team_id: teamId,
        },
      };
    }

    const models = await fetchJson<XaiModelsResponse>(MODELS_URL, { headers });
    const count = Array.isArray(models.data) ? models.data.length : 0;

    return {
      provider: "grok",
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
          source: "api.x.ai/v1/models",
          note: "Standard xAI keys do not expose billing; add a Management key + Team ID in /keys for prepaid balance.",
        },
      ],
      raw: {
        source: MODELS_URL,
        credential_source: account.source,
        models_count: count,
      },
    };
  } catch (error) {
    return snapshotFromError("grok", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchXaiGrokSnapshots(): Promise<ProviderSnapshot[]> {
  const [{ accounts, errors }, subscriptionSnapshots] = await Promise.all([
    discoverKeyAccounts({
      provider: "grok",
      envVars: [
        { name: "XAI_MANAGEMENT_KEY", role: "management", label: "XAI_MANAGEMENT_KEY" },
        { name: "XAI_API_KEY", role: "api", label: "XAI_API_KEY" },
      ],
      roles: ["management", "api"],
    }),
    fetchXSubscriptionSnapshots().catch(() => [] as ProviderSnapshot[]),
  ]);

  if (
    accounts.length === 0 &&
    errors.length === 0 &&
    subscriptionSnapshots.length === 0
  ) {
    return [
      notConnectedSnapshot(
        "grok",
        "xAI Grok API key or X Subscription session not found; set XAI_API_KEY / XAI_MANAGEMENT_KEY, sign in with `grok login`, or add a Grok key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleXaiGrok));
  return [...subscriptionSnapshots, ...results, ...errors];
}
