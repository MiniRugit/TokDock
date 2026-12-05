import { createHash } from "node:crypto";
import {
  DEFAULT_APINEX_BASE_URL,
  readApinexCredentials,
} from "./credentials/apinex";
import { fetchJson } from "./http";
import { listStoredKeySecrets } from "./stored-keys";
import {
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

export interface ApinexBalanceResponse {
  object?: string;
  balance_usd?: number;
  reserved_usd?: number;
  rpm?: number;
  rpm_plan?: string;
  api_key?: {
    id?: string;
    spent_usd?: number;
    reserved_usd?: number;
  };
}

export interface ApinexModelsResponse {
  data?: Array<{
    id: string;
  }>;
}

interface ApinexAccountSpec {
  id: string;
  label: string;
  apiKey: string;
  baseUrl: string;
  source: string;
}

export function parseApinexWindows(
  balance?: ApinexBalanceResponse,
  models?: ApinexModelsResponse,
): UsageWindow[] {
  const windows: UsageWindow[] = [];

  if (balance) {
    const remaining = numberOrUndefined(balance.balance_usd);
    const used = numberOrUndefined(balance.api_key?.spent_usd);
    const reserved = numberOrUndefined(balance.reserved_usd);
    const rpm = numberOrUndefined(balance.rpm);
    const noteParts: string[] = [];
    if (reserved !== undefined) {
      noteParts.push(`Reserved: $${reserved.toFixed(4)}`);
    }
    if (rpm !== undefined) {
      noteParts.push(
        balance.rpm_plan ? `RPM: ${rpm} (${balance.rpm_plan})` : `RPM: ${rpm}`,
      );
    }

    if (remaining !== undefined || used !== undefined) {
      windows.push({
        id: "balance",
        label: "Balance",
        kind: "balance",
        used,
        remaining,
        unit: "usd",
        quality: "reported",
        confidence: "high",
        source: "APInex /balance",
        note: noteParts.length > 0 ? noteParts.join(" · ") : undefined,
      });
    }
  }

  if (models && Array.isArray(models.data) && models.data.length > 0) {
    windows.push({
      id: "models",
      label: "Available models",
      kind: "custom",
      used: models.data.length,
      unit: "models",
      quality: "reported",
      confidence: "high",
      source: "APInex /models",
    });
  }

  return windows;
}

async function discoverApinexAccounts(): Promise<{
  accounts: ApinexAccountSpec[];
  errors: ProviderSnapshot[];
}> {
  const accounts: ApinexAccountSpec[] = [];
  const seenFingerprints = new Set<string>();
  const errors: ProviderSnapshot[] = [];

  try {
    const local = await readApinexCredentials();
    const fp = createHash("sha256").update(local.apiKey).digest("hex").slice(0, 16);
    seenFingerprints.add(fp);
    accounts.push({
      id: `apinex-${local.source}`,
      label: local.source === "env" ? "APINEX_API_KEY" : "APInex config",
      apiKey: local.apiKey,
      baseUrl: local.baseUrl,
      source: local.source,
    });
  } catch {
    // No env/config credentials; fall through to stored keys.
  }

  const stored = await listStoredKeySecrets("apinex", "api");
  for (const item of stored.items) {
    const fp = createHash("sha256").update(item.secret).digest("hex").slice(0, 16);
    if (seenFingerprints.has(fp)) continue;
    seenFingerprints.add(fp);
    const metaBase =
      typeof item.key.metadata.base_url === "string" &&
      item.key.metadata.base_url.trim()
        ? item.key.metadata.base_url.trim()
        : DEFAULT_APINEX_BASE_URL;
    accounts.push({
      id: item.key.id,
      label: item.key.label,
      apiKey: item.secret,
      baseUrl: metaBase,
      source: "stored",
    });
  }

  for (const err of stored.errors) {
    errors.push(
      snapshotFromError("apinex", new Error(err.message), {
        id: err.key.id,
        label: err.key.label,
      }),
    );
  }

  return { accounts, errors };
}

async function fetchSingleApinexAccount(
  account: ApinexAccountSpec,
): Promise<ProviderSnapshot> {
  const base = account.baseUrl.replace(/\/$/, "");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${account.apiKey}`,
    "User-Agent": "tokenscope/0.1",
  };

  try {
    const [balanceResult, modelsResult] = await Promise.allSettled([
      fetchJson<ApinexBalanceResponse>(`${base}/balance`, { headers }),
      fetchJson<ApinexModelsResponse>(`${base}/models`, { headers }),
    ]);

    if (
      balanceResult.status === "rejected" &&
      modelsResult.status === "rejected"
    ) {
      throw balanceResult.reason;
    }

    const balance =
      balanceResult.status === "fulfilled" ? balanceResult.value : undefined;
    const models =
      modelsResult.status === "fulfilled" ? modelsResult.value : undefined;
    const windows = parseApinexWindows(balance, models);

    return {
      provider: "apinex",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
        plan: balance?.rpm_plan ?? "API",
      },
      fetchedAt: new Date().toISOString(),
      status: windows.length > 0 ? "ok" : "unavailable",
      message:
        windows.length > 0 ? undefined : "APInex returned no balance or model data.",
      windows,
      raw: {
        source: base,
        credential_source: account.source,
        balance_usd: balance?.balance_usd ?? null,
        reserved_usd: balance?.reserved_usd ?? null,
        rpm: balance?.rpm ?? null,
        models_count: models?.data?.length ?? 0,
      },
    };
  } catch (error) {
    return snapshotFromError("apinex", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchApinexSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverApinexAccounts();

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "apinex",
        "APInex credentials not found; set APINEX_API_KEY, configure ~/.config/apinex/config.json, or add an APInex key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleApinexAccount));
  return [...results, ...errors];
}
