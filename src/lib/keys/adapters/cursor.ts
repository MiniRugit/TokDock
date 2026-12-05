import { errorMessage, keyRequest } from "../http";
import type {
  KeyUsageResult,
  KeyUsageWindow,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

const BASE = "https://api2.cursor.sh";
const CONNECT_HEADERS = {
  "content-type": "application/json",
  "connect-protocol-version": "1",
};

interface CursorSession {
  accessToken?: string;
}

interface CursorMe {
  email?: string;
  name?: string;
}

interface CursorPlanUsage {
  apiPercentUsed?: number;
  totalPercentUsed?: number;
  autoPercentUsed?: number;
}

interface CursorUsage {
  billingCycleEnd?: number | string;
  planUsage?: CursorPlanUsage;
}

function cursorEpoch(value: number | string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  const milliseconds = numeric > 1e12 ? numeric : numeric * 1000;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

async function post<T>(
  path: string,
  token: string,
  body = "{}",
): Promise<{ response: Awaited<ReturnType<typeof keyRequest>>; data?: T }> {
  const response = await keyRequest(`${BASE}/${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      ...CONNECT_HEADERS,
    },
    body,
  });
  return {
    response,
    data: response.ok ? (response.data as T) : undefined,
  };
}

async function exchange(apiKey: string) {
  return post<CursorSession>("auth/exchange_user_api_key", apiKey);
}

async function fetchEmail(accessToken: string): Promise<string | undefined> {
  try {
    const { data } = await post<CursorMe>(
      "aiserver.v1.DashboardService/GetMe",
      accessToken,
    );
    return typeof data?.email === "string" && data.email.includes("@")
      ? data.email
      : undefined;
  } catch {
    return undefined;
  }
}

async function validate(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const { response, data } = await exchange(secret);

  if (response.status === 401 || response.status === 403) {
    return { status: "invalid", checkedAt, message: "Cursor rejected this API key" };
  }
  if (!response.ok || typeof data?.accessToken !== "string") {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }

  const email = await fetchEmail(data.accessToken);
  return {
    status: "valid",
    checkedAt,
    email,
    accountId: email,
    message: email ? `Valid for ${email}` : "Cursor API key is valid",
  };
}

async function usage(secret: string): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  const { response, data: session } = await exchange(secret);
  if (!response.ok || typeof session?.accessToken !== "string") {
    throw new Error(errorMessage(response));
  }

  const { response: usageResponse, data } = await post<CursorUsage>(
    "aiserver.v1.DashboardService/GetCurrentPeriodUsage",
    session.accessToken,
  );
  if (!usageResponse.ok) throw new Error(errorMessage(usageResponse));

  const resetsAt = cursorEpoch(data?.billingCycleEnd);
  const windows: KeyUsageWindow[] = [];
  for (const [id, label, field] of [
    ["api", "API", "apiPercentUsed"],
    ["total", "Total usage", "totalPercentUsed"],
    ["auto", "Auto", "autoPercentUsed"],
  ] as const) {
    const value = data?.planUsage?.[field];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    windows.push({
      id,
      label,
      kind: "custom",
      usedPercent: Math.round(value * 10) / 10,
      remainingPercent: Math.round((100 - value) * 10) / 10,
      unit: "percent",
      resetsAt,
    });
  }

  return {
    quality: "reported",
    source: "api2.cursor.sh DashboardService",
    checkedAt,
    windows,
    note:
      windows.length > 0
        ? undefined
        : "Cursor returned no plan usage windows for this key.",
  };
}

export const cursorAdapter: ProviderKeyAdapter = {
  provider: "cursor",
  name: "Cursor",
  capabilities: {
    create: false,
    revoke: false,
    rotate: false,
    validate: true,
    usage: true,
    usageQuality: "reported",
  },
  validate,
  usage,
};
