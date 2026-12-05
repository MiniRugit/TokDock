import { createHash } from "node:crypto";
import { readGroqCredentials } from "./credentials/groq";
import { fetchJsonWithHeaders } from "./http";
import { listStoredKeySecrets } from "./stored-keys";
import {
  clampPercent,
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const MODELS_URL = "https://api.groq.com/openai/v1/models";

interface GroqModelsResponse {
  data?: Array<{
    id: string;
    owned_by?: string;
    active?: boolean;
  }>;
}

interface GroqAccountSpec {
  id: string;
  label: string;
  apiKey: string;
  source: string;
}

function headerNumber(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseDurationToIso(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return new Date(parsedDate).toISOString();
  }

  let totalMs = 0;
  const regex = /(\d+(?:\.\d+)?)(ms|s|m|h|d)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(trimmed)) !== null) {
    const value = Number(match[1]);
    const unit = match[2].toLowerCase();
    if (!Number.isFinite(value)) continue;
    if (unit === "ms") totalMs += value;
    else if (unit === "s") totalMs += value * 1000;
    else if (unit === "m") totalMs += value * 60_000;
    else if (unit === "h") totalMs += value * 3_600_000;
    else if (unit === "d") totalMs += value * 86_400_000;
  }

  return totalMs > 0 ? new Date(Date.now() + totalMs).toISOString() : undefined;
}

export function parseGroqRateLimitWindows(headers: Headers): UsageWindow[] {
  const windows: UsageWindow[] = [];

  const reqLimit = headerNumber(headers, "x-ratelimit-limit-requests");
  const reqRemaining = headerNumber(headers, "x-ratelimit-remaining-requests");
  if (reqLimit !== undefined && reqLimit > 0 && reqRemaining !== undefined) {
    const used = Math.max(0, reqLimit - reqRemaining);
    const usedPercent = clampPercent((used / reqLimit) * 100);
    windows.push({
      id: "rpd",
      label: "Daily requests",
      kind: "daily",
      used,
      limit: reqLimit,
      remaining: reqRemaining,
      usedPercent,
      remainingPercent: clampPercent(100 - usedPercent),
      unit: "requests",
      resetsAt: parseDurationToIso(headers.get("x-ratelimit-reset-requests")),
      quality: "reported",
      confidence: "high",
      source: "api.groq.com/openai/v1/models",
    });
  }

  const tokLimit = headerNumber(headers, "x-ratelimit-limit-tokens");
  const tokRemaining = headerNumber(headers, "x-ratelimit-remaining-tokens");
  if (tokLimit !== undefined && tokLimit > 0 && tokRemaining !== undefined) {
    const used = Math.max(0, tokLimit - tokRemaining);
    const usedPercent = clampPercent((used / tokLimit) * 100);
    windows.push({
      id: "tpm",
      label: "Tokens per minute",
      kind: "custom",
      used,
      limit: tokLimit,
      remaining: tokRemaining,
      usedPercent,
      remainingPercent: clampPercent(100 - usedPercent),
      unit: "tokens",
      resetsAt: parseDurationToIso(headers.get("x-ratelimit-reset-tokens")),
      quality: "reported",
      confidence: "high",
      source: "api.groq.com/openai/v1/models",
    });
  }

  return windows;
}

export function parseGroqModelsResponse(
  payload: GroqModelsResponse,
  headers: Headers,
): UsageWindow[] {
  const windows = parseGroqRateLimitWindows(headers);
  const models = Array.isArray(payload.data) ? payload.data : [];
  const activeCount = models.filter((m) => m.active !== false).length;

  if (activeCount > 0 || windows.length === 0) {
    windows.push({
      id: "models",
      label: "Active models",
      kind: "custom",
      used: numberOrUndefined(activeCount) ?? 0,
      unit: "models",
      quality: "reported",
      confidence: "high",
      source: "api.groq.com/openai/v1/models",
      note: "Groq exposes RPM/TPM/RPD headers per model on inference responses; no standalone usage endpoint exists.",
    });
  }

  return windows;
}

async function discoverGroqAccounts(): Promise<{
  accounts: GroqAccountSpec[];
  errors: ProviderSnapshot[];
}> {
  const accounts: GroqAccountSpec[] = [];
  const seenFingerprints = new Set<string>();
  const errors: ProviderSnapshot[] = [];

  try {
    const local = await readGroqCredentials();
    const fp = createHash("sha256").update(local.apiKey).digest("hex").slice(0, 16);
    seenFingerprints.add(fp);
    accounts.push({
      id: `groq-${local.source}`,
      label: local.source === "env" ? "GROQ_API_KEY" : "Groq CLI config",
      apiKey: local.apiKey,
      source: local.source,
    });
  } catch {
    // No env/config credentials; fall through to stored keys.
  }

  const stored = await listStoredKeySecrets("groq", "api");
  for (const item of stored.items) {
    const fp = createHash("sha256").update(item.secret).digest("hex").slice(0, 16);
    if (seenFingerprints.has(fp)) continue;
    seenFingerprints.add(fp);
    accounts.push({
      id: item.key.id,
      label: item.key.label,
      apiKey: item.secret,
      source: "stored",
    });
  }

  for (const err of stored.errors) {
    errors.push(
      snapshotFromError("groq", new Error(err.message), {
        id: err.key.id,
        label: err.key.label,
      }),
    );
  }

  return { accounts, errors };
}

async function fetchSingleGroqAccount(
  account: GroqAccountSpec,
): Promise<ProviderSnapshot> {
  try {
    const { data, headers } = await fetchJsonWithHeaders<GroqModelsResponse>(
      MODELS_URL,
      {
        headers: {
          Authorization: `Bearer ${account.apiKey}`,
          "User-Agent": "tokenscope/0.1",
        },
      },
    );

    const windows = parseGroqModelsResponse(data, headers);

    return {
      provider: "groq",
      category: "api_quota",
      account: {
        id: account.id,
        label: account.label,
        plan: "API",
      },
      fetchedAt: new Date().toISOString(),
      status: "ok",
      windows,
      raw: {
        source: "api.groq.com/openai/v1/models",
        credential_source: account.source,
        models_count: Array.isArray(data.data) ? data.data.length : 0,
      },
    };
  } catch (error) {
    return snapshotFromError("groq", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchGroqSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverGroqAccounts();

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "groq",
        "Groq API key not found; set GROQ_API_KEY, configure ~/.config/groq/config.json, or add a Groq key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleGroqAccount));
  return [...results, ...errors];
}
