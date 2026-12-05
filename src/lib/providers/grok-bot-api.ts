import { randomUUID } from "node:crypto";
import { fetchJson } from "./http";
import { isoOrUndefined, ProviderError } from "./types";

const BASE = "https://api2.cursor.sh";
export const GROK_BOT_USAGE_URL = `${BASE}/aiserver.v1.DashboardService/GetSandUsageStatus`;
export const GROK_BOT_PERIOD_URL = `${BASE}/aiserver.v1.DashboardService/GetCurrentPeriodUsage`;
const EXCHANGE_URL = `${BASE}/auth/exchange_user_api_key`;
const ME_URL = `${BASE}/aiserver.v1.DashboardService/GetMe`;

export function createCursorChecksum(
  machineId: string = randomUUID(),
  nowMs = Date.now(),
): string {
  const ks = Math.floor(nowMs / 1_000_000);
  const bytes = new Uint8Array([
    (ks >> 40) & 255,
    (ks >> 32) & 255,
    (ks >> 24) & 255,
    (ks >> 16) & 255,
    (ks >> 8) & 255,
    ks & 255,
  ]);
  let prev = 165;
  for (let i = 0; i < bytes.length; i += 1) {
    const current = bytes[i] ?? 0;
    bytes[i] = ((current ^ prev) + (i % 256)) & 255;
    prev = bytes[i] ?? 0;
  }
  return Buffer.from(bytes).toString("base64url") + machineId;
}

export interface GrokBotPeriodUsage {
  billingCycleEnd?: string | number | null;
  spendLimitUsage?: {
    individualUsed?: number | null;
    individualLimit?: number | null;
    individualRemaining?: number | null;
    totalSpend?: number | null;
  } | null;
  planUsage?: {
    includedSpend?: number | null;
    limit?: number | null;
    remaining?: number | null;
  } | null;
}

export interface GrokBotStatus {
  usagePercent?: number | null;
  usage_percent?: number | null;
  nextResetTimestampUtc?: string | null;
  next_reset_timestamp_utc?: string | null;
  currentPeriodStart?: string | null;
  current_period_start?: string | null;
  hasAvailableUsage?: boolean | null;
  has_available_usage?: boolean | null;
  hasNonZeroIncludedLimit?: boolean | null;
  has_non_zero_included_limit?: boolean | null;
  includedLimitZero?: boolean | null;
  included_limit_zero?: boolean | null;
  usesPooledEnterpriseAllowance?: boolean | null;
  uses_pooled_enterprise_allowance?: boolean | null;
  grokPlanLabel?: string | null;
  grok_plan_label?: string | null;
  includedUsageSuperGrokPlan?: string | null;
  included_usage_super_grok_plan?: string | null;
  cursorPlanName?: string | null;
  cursor_plan_name?: string | null;
  onDemandSettings?: {
    visible?: boolean | null;
    eligible?: boolean | null;
    enabled?: boolean | null;
  } | null;
}

interface GrokBotSession {
  accessToken?: string;
}

interface GrokBotMe {
  email?: string;
}

function baseHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/json",
    "Content-Type": "application/json",
    "connect-protocol-version": "1",
    "User-Agent": "tokenscope/0.1",
  };
}

function sandHeaders(
  accessToken: string,
  teamId?: string,
): Record<string, string> {
  return {
    ...baseHeaders(accessToken),
    "x-cursor-checksum": createCursorChecksum(),
    "x-cursor-client-type": "sand",
    "x-cursor-client-version": "0.24.0",
    "x-request-id": randomUUID(),
    ...(teamId ? { "X-Cursor-Team-Id": teamId } : {}),
  };
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export function grokBotUsagePercent(
  status: GrokBotStatus,
): number | undefined {
  return numberValue(status.usagePercent ?? status.usage_percent);
}

export function grokBotReset(status: GrokBotStatus): string | undefined {
  return isoOrUndefined(
    status.nextResetTimestampUtc ?? status.next_reset_timestamp_utc,
  );
}

export function grokBotPeriodStart(status: GrokBotStatus): string | undefined {
  return isoOrUndefined(status.currentPeriodStart ?? status.current_period_start);
}

export function grokBotPlan(status: GrokBotStatus): string | undefined {
  return (
    status.grokPlanLabel?.trim() ||
    status.grok_plan_label?.trim() ||
    status.includedUsageSuperGrokPlan?.trim() ||
    status.included_usage_super_grok_plan?.trim() ||
    status.cursorPlanName?.trim() ||
    status.cursor_plan_name?.trim() ||
    undefined
  );
}

export function grokBotFlags(status: GrokBotStatus): {
  pooled: boolean;
  hasAvailableUsage?: boolean;
  hasNonZeroIncludedLimit?: boolean;
  includedLimitZero?: boolean;
  onDemandEnabled?: boolean;
} {
  return {
    pooled:
      booleanValue(
        status.usesPooledEnterpriseAllowance ??
          status.uses_pooled_enterprise_allowance,
      ) === true,
    hasAvailableUsage: booleanValue(
      status.hasAvailableUsage ?? status.has_available_usage,
    ),
    hasNonZeroIncludedLimit: booleanValue(
      status.hasNonZeroIncludedLimit ?? status.has_non_zero_included_limit,
    ),
    includedLimitZero: booleanValue(
      status.includedLimitZero ?? status.included_limit_zero,
    ),
    onDemandEnabled: booleanValue(status.onDemandSettings?.enabled),
  };
}

export async function exchangeGrokBotApiKey(apiKey: string): Promise<string> {
  try {
    const session = await fetchJson<GrokBotSession>(EXCHANGE_URL, {
      method: "POST",
      headers: baseHeaders(apiKey),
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
      throw new ProviderError(
        "auth_expired",
        "Cursor rejected this API key for Grok Bot usage",
      );
    }

    throw error;
  }
}

export async function fetchGrokBotStatus(
  accessToken: string,
  teamId?: string,
): Promise<GrokBotStatus> {
  return fetchJson<GrokBotStatus>(GROK_BOT_USAGE_URL, {
    method: "POST",
    headers: sandHeaders(accessToken, teamId),
    body: "{}",
  });
}

export async function fetchGrokBotPeriodUsage(
  accessToken: string,
  teamId?: string,
): Promise<GrokBotPeriodUsage | undefined> {
  try {
    return await fetchJson<GrokBotPeriodUsage>(GROK_BOT_PERIOD_URL, {
      method: "POST",
      headers: sandHeaders(accessToken, teamId),
      body: "{}",
    });
  } catch {
    return undefined;
  }
}

export async function fetchGrokBotEmail(
  accessToken: string,
): Promise<string | undefined> {
  try {
    const me = await fetchJson<GrokBotMe>(ME_URL, {
      method: "POST",
      headers: sandHeaders(accessToken),
      body: "{}",
    });

    return typeof me.email === "string" && me.email.includes("@")
      ? me.email
      : undefined;
  } catch {
    return undefined;
  }
}
