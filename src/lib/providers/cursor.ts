import { createHash } from "node:crypto";

import {
  readCursorCredentials,
  type CursorCredentials,
} from "./credentials/cursor";
import { fetchJson } from "./http";
import { listStoredKeySecrets } from "./stored-keys";
import {
  clampPercent,
  epochToIso,
  isoOrUndefined,
  numberOrUndefined,
  ProviderError,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const BASE = "https://api2.cursor.sh";
const USAGE_URL = `${BASE}/aiserver.v1.DashboardService/GetCurrentPeriodUsage`;
const ME_URL = `${BASE}/aiserver.v1.DashboardService/GetMe`;
const EXCHANGE_URL = `${BASE}/auth/exchange_user_api_key`;

interface CursorPlanUsage {
  apiPercentUsed?: number | null;
  totalPercentUsed?: number | null;
  autoPercentUsed?: number | null;
}

interface CursorUsageResponse {
  planUsage?: CursorPlanUsage;
  billingCycleEnd?: number | string | null;
}

interface CursorMeResponse {
  email?: string;
}

interface CursorSessionResponse {
  accessToken?: string;
}

function cursorHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    "connect-protocol-version": "1",
    "User-Agent": "tokenscope/0.1",
  };
}

function resetAt(value: number | string | null | undefined): string | undefined {
  if (typeof value === "number") {
    return epochToIso(value);
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (Number.isFinite(numeric) && numeric > 0) {
      return epochToIso(numeric);
    }

    return isoOrUndefined(value);
  }

  return undefined;
}

function percentWindow(
  id: string,
  label: string,
  value: number | undefined,
  resetsAt: string | undefined,
): UsageWindow | undefined {
  if (value === undefined) {
    return undefined;
  }

  const usedPercent = clampPercent(value);

  return {
    id,
    label,
    kind: "monthly",
    usedPercent,
    remainingPercent: clampPercent(100 - usedPercent),
    unit: "percent",
    resetsAt,
    quality: "reported",
    confidence: "high",
    source: "Cursor dashboard",
  };
}

export function normalizeCursorPayload(
  payload: CursorUsageResponse,
  credentials: Pick<CursorCredentials, "email" | "plan" | "source">,
  email?: string,
  account?: ProviderSnapshot["account"],
): ProviderSnapshot {
  const planUsage = payload.planUsage;
  const resetsAt = resetAt(payload.billingCycleEnd);
  const apiPercent = numberOrUndefined(planUsage?.apiPercentUsed);
  const totalPercent = numberOrUndefined(planUsage?.totalPercentUsed);
  const autoPercent = numberOrUndefined(planUsage?.autoPercentUsed);
  const windows = [
    percentWindow("api", "API", apiPercent, resetsAt),
    percentWindow("total", "Total usage", totalPercent, resetsAt),
    percentWindow("auto", "Auto", autoPercent, resetsAt),
  ].filter((window): window is UsageWindow => window !== undefined);
  const accountEmail = email ?? credentials.email ?? account?.email;
  const plan = credentials.plan?.trim() || account?.plan;
  const isSharedXSub = Boolean(plan && /x\s*subscription|xpass/i.test(plan));
  const annotatedWindows = isSharedXSub
    ? windows.map((w) => ({
        ...w,
        note: "Shared weekly pool under The X Subscription (Grok + Cursor + Grok Bot).",
      }))
    : windows;
  const base = {
    provider: "cursor" as const,
    account: {
      id: account?.id ?? "cursor-local",
      label: account?.label ?? "Cursor local",
      email: accountEmail,
      plan,
    },
    fetchedAt: new Date().toISOString(),
    windows: annotatedWindows,
    raw: {
      source: "Cursor dashboard",
      credential_source: credentials.source,
      email: accountEmail ?? null,
      plan: plan ?? null,
      shared_x_subscription: isSharedXSub,
      billing_cycle_end: resetsAt ?? null,
      api_percent_used: apiPercent ?? null,
      total_percent_used: totalPercent ?? null,
      auto_percent_used: autoPercent ?? null,
    },
  };

  if (windows.length === 0) {
    return {
      ...base,
      status: "unavailable",
      message: "Cursor returned no quota windows",
    };
  }

  return { ...base, status: "ok" };
}

async function exchangeCursorApiKey(apiKey: string): Promise<string> {
  try {
    const session = await fetchJson<CursorSessionResponse>(EXCHANGE_URL, {
      method: "POST",
      headers: cursorHeaders(apiKey),
      body: "{}",
    });

    if (!session.accessToken) {
      throw new ProviderError(
        "error",
        "Cursor authentication returned no session token",
      );
    }

    return session.accessToken;
  } catch (error) {
    if (error instanceof ProviderError && error.status === "auth_expired") {
      throw new ProviderError("auth_expired", "Cursor rejected this API key");
    }

    throw error;
  }
}

async function fetchCursorAccount(
  accessToken: string,
  credentials: Pick<CursorCredentials, "email" | "plan" | "source">,
  account: ProviderSnapshot["account"],
): Promise<ProviderSnapshot> {
  const headers = cursorHeaders(accessToken);
  let usagePayload: CursorUsageResponse;

  try {
    usagePayload = await fetchJson<CursorUsageResponse>(USAGE_URL, {
      method: "POST",
      headers,
      body: "{}",
    });
  } catch (error) {
    if (error instanceof ProviderError && error.status === "auth_expired") {
      throw new ProviderError(
        "auth_expired",
        "Cursor session expired; open Cursor to refresh it",
      );
    }

    throw error;
  }

  let me: CursorMeResponse | undefined;

  try {
    me = await fetchJson<CursorMeResponse>(ME_URL, {
      method: "POST",
      headers,
      body: "{}",
    });
  } catch {
    me = undefined;
  }

  const email =
    typeof me?.email === "string" && me.email.includes("@")
      ? me.email
      : undefined;

  return normalizeCursorPayload(usagePayload, credentials, email, account);
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function fetchCursorSnapshots(): Promise<ProviderSnapshot[]> {
  const accounts: Array<{
    accessToken: string;
    credentials: Pick<CursorCredentials, "email" | "plan" | "source">;
    account: ProviderSnapshot["account"];
    error?: unknown;
  }> = [];

  try {
    const credentials = await readCursorCredentials();
    accounts.push({
      accessToken: credentials.accessToken,
      credentials,
      account: {
        id: "cursor-local",
        label: "Cursor local",
        email: credentials.email,
        plan: credentials.plan,
      },
    });
  } catch {
    // Stored API keys can still provide accounts.
  }

  try {
    const stored = await listStoredKeySecrets("cursor", "api");
    for (const item of stored.items) {
      try {
        const accessToken = await exchangeCursorApiKey(item.secret);
        accounts.push({
          accessToken,
          credentials: { source: "stored", email: item.key.email },
          account: {
            id: `cursor-${item.key.id}`,
            label: item.key.label,
            email: item.key.email,
          },
        });
      } catch (error) {
        accounts.push({
          accessToken: "",
          credentials: { source: "stored", email: item.key.email },
          account: {
            id: `cursor-${item.key.id}`,
            label: item.key.label,
            email: item.key.email,
          },
          error,
        });
      }
    }
    for (const failed of stored.errors) {
      accounts.push({
        accessToken: "",
        credentials: { source: "stored", email: failed.key.email },
        account: {
          id: `cursor-${failed.key.id}`,
          label: failed.key.label,
          email: failed.key.email,
        },
        error: new ProviderError("error", failed.message),
      });
    }
  } catch {
    // A missing or malformed local store should not hide the local account.
  }

  const seen = new Set<string>();
  const unique = accounts.filter((account) => {
    if (!account.accessToken) {
      return true;
    }
    const hash = tokenHash(account.accessToken);
    if (seen.has(hash)) {
      return false;
    }
    seen.add(hash);
    return true;
  });

  if (unique.length === 0) {
    return [
      notConnectedSnapshot(
        "cursor",
        "Cursor session not found; open Cursor once or add a Cursor API key in API Keys.",
      ),
    ];
  }

  return Promise.all(
    unique.map(async (entry) => {
      if (!entry.accessToken) {
        return snapshotFromError(
          "cursor",
          entry.error ??
            new ProviderError(
              "error",
              "The stored key could not be authenticated or decrypted.",
            ),
          entry.account,
        );
      }

      try {
        return await fetchCursorAccount(
          entry.accessToken,
          entry.credentials,
          entry.account,
        );
      } catch (error) {
        return snapshotFromError("cursor", error, entry.account);
      }
    }),
  );
}
