import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { discoverKeyAccounts, type DiscoveredKeyAccount } from "./accounts";
import { fetchJson } from "./http";
import { isRecord } from "./jwt";
import {
  clampPercent,
  isoOrUndefined,
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const execFileAsync = promisify(execFile);
const COPILOT_USER_URL = "https://api.github.com/copilot_internal/user";

interface CopilotQuotaSnapshot {
  entitlement?: number;
  remaining?: number;
  percent_remaining?: number;
  unlimited?: boolean;
}

export interface CopilotUserResponse {
  copilot_plan?: string;
  access_type_sku?: string;
  quota_reset_date?: string;
  quota_reset_date_utc?: string;
  limited_user_reset_date?: string;
  quota_snapshots?: Record<string, CopilotQuotaSnapshot>;
  limited_user_quotas?: Record<string, number>;
  monthly_quotas?: Record<string, number>;
}

const QUOTA_LABELS: Record<string, string> = {
  chat: "Chat",
  completions: "Completions",
  premium_interactions: "Premium interactions",
};

export function parseCopilotQuotaWindows(
  payload: CopilotUserResponse,
): UsageWindow[] {
  const resetsAt = isoOrUndefined(
    payload.quota_reset_date_utc ??
      payload.quota_reset_date ??
      payload.limited_user_reset_date,
  );
  const windows: UsageWindow[] = [];

  const snapshots = payload.quota_snapshots;
  if (isRecord(snapshots)) {
    for (const [key, raw] of Object.entries(snapshots)) {
      if (!isRecord(raw) || raw.unlimited === true) continue;
      const entitlement = numberOrUndefined(raw.entitlement);
      const remaining = numberOrUndefined(raw.remaining);
      const percentRemaining = numberOrUndefined(raw.percent_remaining);

      let usedPercent: number | undefined;
      let remainingPercent: number | undefined;
      if (percentRemaining !== undefined) {
        remainingPercent = clampPercent(percentRemaining);
        usedPercent = clampPercent(100 - remainingPercent);
      } else if (
        entitlement !== undefined &&
        entitlement > 0 &&
        remaining !== undefined
      ) {
        remainingPercent = clampPercent((remaining / entitlement) * 100);
        usedPercent = clampPercent(100 - remainingPercent);
      }

      if (usedPercent === undefined && remaining === undefined) continue;

      windows.push({
        id: key,
        label: QUOTA_LABELS[key] ?? key,
        kind: "monthly",
        used:
          entitlement !== undefined && remaining !== undefined
            ? Math.max(0, entitlement - remaining)
            : undefined,
        limit: entitlement,
        remaining,
        usedPercent,
        remainingPercent,
        unit: entitlement !== undefined ? "requests" : "percent",
        resetsAt,
        quality: "reported",
        confidence: "high",
        source: "api.github.com/copilot_internal/user",
      });
    }
  }

  if (
    windows.length === 0 &&
    isRecord(payload.limited_user_quotas) &&
    isRecord(payload.monthly_quotas)
  ) {
    for (const [key, remainingRaw] of Object.entries(
      payload.limited_user_quotas,
    )) {
      const remaining = numberOrUndefined(remainingRaw);
      const limit = numberOrUndefined(payload.monthly_quotas[key]);
      if (remaining === undefined || limit === undefined || limit <= 0) {
        continue;
      }
      const used = Math.max(0, limit - remaining);
      const usedPercent = clampPercent((used / limit) * 100);
      windows.push({
        id: key,
        label: QUOTA_LABELS[key] ?? key,
        kind: "monthly",
        used,
        limit,
        remaining,
        usedPercent,
        remainingPercent: clampPercent(100 - usedPercent),
        unit: "requests",
        resetsAt,
        quality: "reported",
        confidence: "high",
        source: "api.github.com/copilot_internal/user",
      });
    }
  }

  return windows;
}

async function readGhCliToken(): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync("gh", ["auth", "token"], {
      timeout: 5_000,
      maxBuffer: 64 * 1024,
    });
    const token = stdout.trim();
    return token || undefined;
  } catch {
    return undefined;
  }
}

async function fetchSingleCopilotAccount(
  account: DiscoveredKeyAccount,
): Promise<ProviderSnapshot> {
  try {
    const payload = await fetchJson<CopilotUserResponse>(COPILOT_USER_URL, {
      headers: {
        Authorization: `token ${account.secret}`,
        Accept: "application/vnd.github+json",
        "Editor-Version": "vscode/1.96.2",
        "Editor-Plugin-Version": "copilot-chat/0.26.7",
        "User-Agent": "tokenscope/0.1",
      },
    });
    const windows = parseCopilotQuotaWindows(payload);
    const plan = payload.copilot_plan ?? payload.access_type_sku ?? "Copilot";

    return {
      provider: "copilot",
      category: "subscription",
      account: {
        id: account.id,
        label: account.label,
        plan,
      },
      fetchedAt: new Date().toISOString(),
      status: windows.length > 0 ? "ok" : "unavailable",
      message:
        windows.length > 0
          ? undefined
          : "GitHub Copilot returned no metered quota windows (plan may be unlimited).",
      windows,
      raw: {
        source: COPILOT_USER_URL,
        credential_source: account.source,
        plan,
        reset_date: payload.quota_reset_date_utc ?? payload.quota_reset_date ?? null,
      },
    };
  } catch (error) {
    return snapshotFromError("copilot", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchCopilotSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverKeyAccounts({
    provider: "copilot",
    envVars: [{ name: "GITHUB_TOKEN", label: "GITHUB_TOKEN" }],
    extraLocal: async () => {
      const token = await readGhCliToken();
      if (!token) return [];
      return [
        {
          id: "copilot-gh-cli",
          label: "GitHub CLI (gh)",
          secret: token,
          source: "gh-cli",
        },
      ];
    },
  });

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "copilot",
        "GitHub Copilot token not found; sign in with `gh auth login`, set GITHUB_TOKEN, or add a Copilot token in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleCopilotAccount));
  return [...results, ...errors];
}
