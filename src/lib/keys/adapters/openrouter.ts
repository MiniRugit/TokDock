import { errorMessage, keyRequest } from "../http";
import type {
  CreatedRemoteKey,
  KeyUsageResult,
  KeyUsageWindow,
  KeyValidationResult,
  ProviderKeyAdapter,
  ProvisionKeyInput,
  StoredKey,
} from "../types";

const BASE = "https://openrouter.ai/api/v1";

interface OpenRouterKeyData {
  label?: string;
  limit?: number | null;
  usage?: number;
  limit_remaining?: number | null;
  limit_reset?: string | null;
  is_free_tier?: boolean;
  is_provisioning_key?: boolean;
}

interface OpenRouterKeyPayload {
  data?: OpenRouterKeyData;
}

interface OpenRouterCreatePayload {
  data?: { hash?: string; name?: string; label?: string };
  key?: string;
}

interface OpenRouterCreditsPayload {
  data?: { total_credits?: number; total_usage?: number };
}

function auth(secret: string): Record<string, string> {
  return { Authorization: `Bearer ${secret}` };
}

function usageWindow(data: OpenRouterKeyData): KeyUsageWindow | undefined {
  const used = typeof data.usage === "number" ? data.usage : undefined;
  const limit = typeof data.limit === "number" ? data.limit : undefined;
  const remaining =
    typeof data.limit_remaining === "number"
      ? data.limit_remaining
      : limit !== undefined && used !== undefined
        ? Math.max(0, limit - used)
        : undefined;

  if (used === undefined && limit === undefined && remaining === undefined) {
    return undefined;
  }

  const usedPercent =
    limit !== undefined && limit > 0 && used !== undefined
      ? Math.round((used / limit) * 1000) / 10
      : undefined;
  const remainingPercent =
    usedPercent === undefined ? undefined : Math.round((100 - usedPercent) * 10) / 10;

  return {
    id: "credits",
    label: "Credits",
    kind: "balance",
    used,
    limit,
    remaining,
    usedPercent,
    remainingPercent,
    unit: "usd",
    note: data.limit_reset ? `Limit resets ${data.limit_reset}` : undefined,
  };
}

async function creditsWindow(
  secret: string,
  fallback: OpenRouterKeyData,
): Promise<KeyUsageWindow | undefined> {
  const direct = usageWindow(fallback);
  if (direct?.limit !== undefined) return direct;

  const response = await keyRequest(`${BASE}/credits`, {
    headers: auth(secret),
  });
  if (!response.ok) return direct;

  const data = (response.data as OpenRouterCreditsPayload).data;
  const total =
    typeof data?.total_credits === "number" ? data.total_credits : undefined;
  const used =
    typeof data?.total_usage === "number" ? data.total_usage : undefined;
  if (total === undefined && used === undefined) return direct;

  const remaining =
    total !== undefined && used !== undefined
      ? Math.max(0, total - used)
      : undefined;
  const usedPercent =
    total !== undefined && total > 0 && used !== undefined
      ? Math.round((used / total) * 1000) / 10
      : undefined;

  return {
    id: "credits",
    label: "Credits",
    kind: "balance",
    used,
    limit: total,
    remaining,
    usedPercent,
    remainingPercent:
      usedPercent === undefined ? undefined : Math.round((100 - usedPercent) * 10) / 10,
    unit: "usd",
    note: fallback.is_free_tier ? "Free tier" : undefined,
  };
}

async function validate(
  secret: string,
  key?: StoredKey,
): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const management = key?.role === "management";
  const response = await keyRequest(
    `${BASE}/${management ? "keys" : "key"}`,
    { headers: auth(secret) },
  );

  if (response.status === 401 || response.status === 403) {
    return {
      status: "invalid",
      checkedAt,
      message: errorMessage(response),
    };
  }

  if (!response.ok) {
    return {
      status: "error",
      checkedAt,
      message: errorMessage(response),
    };
  }

  if (management) {
    return {
      status: "valid",
      checkedAt,
      message: "Management key is valid",
    };
  }

  const data = (response.data as OpenRouterKeyPayload).data;
  return {
    status: "valid",
    checkedAt,
    message: data?.is_free_tier ? "Valid (free tier)" : "Key is valid",
  };
}

async function usage(
  secret: string,
  key?: StoredKey,
): Promise<KeyUsageResult> {
  const checkedAt = new Date().toISOString();
  if (key?.role === "management") {
    return {
      quality: "unknown",
      source: "openrouter",
      checkedAt,
      windows: [],
      note: "OpenRouter management keys cannot report their own usage.",
    };
  }

  const response = await keyRequest(`${BASE}/key`, { headers: auth(secret) });
  if (!response.ok) {
    throw new Error(errorMessage(response));
  }

  const data = (response.data as OpenRouterKeyPayload).data ?? {};
  const window = await creditsWindow(secret, data);
  return {
    quality: "reported",
    source: "openrouter.ai/api/v1/key",
    checkedAt,
    windows: window ? [window] : [],
    note: data.is_provisioning_key
      ? "Provisioning key; usage is per managed key."
      : undefined,
  };
}

async function create(
  managementSecret: string,
  input: ProvisionKeyInput,
): Promise<CreatedRemoteKey> {
  const body: Record<string, unknown> = { name: input.label };
  if (input.limit !== undefined) body.limit = input.limit;
  if (input.limitReset) body.limit_reset = input.limitReset;
  if (input.expiresAt) body.expires_at = input.expiresAt;
  if (input.includeByokInLimit !== undefined) {
    body.include_byok_in_limit = input.includeByokInLimit;
  }

  const response = await keyRequest(`${BASE}/keys`, {
    method: "POST",
    headers: {
      ...auth(managementSecret),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) throw new Error(errorMessage(response));

  const payload = response.data as OpenRouterCreatePayload;
  if (typeof payload.key !== "string" || !payload.key) {
    throw new Error("OpenRouter did not return the new key");
  }

  return {
    secret: payload.key,
    keyHash: payload.data?.hash,
    metadata: {
      limit: input.limit ?? null,
      limit_reset: input.limitReset ?? null,
      include_byok_in_limit: input.includeByokInLimit ?? null,
      created_via: "tokenscope",
    },
  };
}

async function revoke(managementSecret: string, key: StoredKey): Promise<void> {
  if (!key.keyHash) {
    throw new Error("OpenRouter key hash is missing; cannot revoke remotely");
  }

  const response = await keyRequest(
    `${BASE}/keys/${encodeURIComponent(key.keyHash)}`,
    {
      method: "DELETE",
      headers: auth(managementSecret),
    },
  );

  if (response.status === 404) return;
  if (!response.ok) throw new Error(errorMessage(response));
}

export const openRouterAdapter: ProviderKeyAdapter = {
  provider: "openrouter",
  name: "OpenRouter",
  capabilities: {
    create: true,
    revoke: true,
    rotate: true,
    validate: true,
    usage: true,
    usageQuality: "reported",
  },
  validate,
  usage,
  create,
  revoke,
};
