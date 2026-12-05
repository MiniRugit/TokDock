import { readGeminiOAuthCredentials } from "./credentials/gemini";
import { fetchJson } from "./http";
import { isRecord } from "./jwt";
import {
  clampPercent,
  isoOrUndefined,
  numberOrUndefined,
  ProviderError,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { snapshotFromError } from "./utils";

const BASE = "https://cloudcode-pa.googleapis.com";
const LOAD_URL = `${BASE}/v1internal:loadCodeAssist`;
const QUOTA_URL = `${BASE}/v1internal:retrieveUserQuota`;

interface LoadCodeAssistResponse {
  cloudaicompanionProject?: string | { id?: string } | null;
  currentTier?: { id?: string; name?: string } | string | null;
  paidTier?: { id?: string; name?: string } | string | null;
}

export interface GeminiQuotaBucket {
  modelId?: string;
  tokenType?: string;
  remainingFraction?: number;
  resetTime?: string;
}

export interface RetrieveUserQuotaResponse {
  buckets?: GeminiQuotaBucket[];
}

function projectIdFromLoad(load: LoadCodeAssistResponse): string | undefined {
  const project = load.cloudaicompanionProject;
  if (typeof project === "string" && project.trim()) {
    return project.trim();
  }
  if (isRecord(project) && typeof project.id === "string" && project.id.trim()) {
    return project.id.trim();
  }
  return undefined;
}

function tierFromLoad(load: LoadCodeAssistResponse): string | undefined {
  for (const tier of [load.currentTier, load.paidTier]) {
    if (typeof tier === "string" && tier.trim()) {
      return tier.trim();
    }
    if (isRecord(tier)) {
      const name = typeof tier.name === "string" ? tier.name.trim() : undefined;
      const id = typeof tier.id === "string" ? tier.id.trim() : undefined;
      if (name || id) return name || id;
    }
  }
  return undefined;
}

export function parseGeminiQuotaBuckets(
  payload: RetrieveUserQuotaResponse,
): UsageWindow[] {
  const buckets = Array.isArray(payload.buckets) ? payload.buckets : [];
  const windows: UsageWindow[] = [];

  for (const bucket of buckets) {
    const remainingFraction = numberOrUndefined(bucket.remainingFraction);
    if (remainingFraction === undefined) {
      continue;
    }

    const modelId =
      typeof bucket.modelId === "string" && bucket.modelId.trim()
        ? bucket.modelId.trim()
        : "Gemini";
    const tokenType =
      typeof bucket.tokenType === "string" && bucket.tokenType.trim()
        ? bucket.tokenType.trim().toLowerCase()
        : "requests";
    const usedPercent = clampPercent((1 - remainingFraction) * 100);
    const remainingPercent = clampPercent(remainingFraction * 100);

    windows.push({
      id: `${modelId}-${tokenType}`,
      label: `${modelId} (${tokenType})`,
      kind: "daily",
      usedPercent,
      remainingPercent,
      unit: "percent",
      resetsAt: isoOrUndefined(bucket.resetTime),
      quality: "reported",
      confidence: "high",
      source: "cloudcode-pa.googleapis.com",
    });
  }

  return windows;
}

export async function fetchGeminiSnapshot(): Promise<ProviderSnapshot> {
  const creds = await readGeminiOAuthCredentials();

  if (creds.expired) {
    throw new ProviderError(
      "auth_expired",
      "Gemini CLI OAuth token expired; run Gemini CLI to refresh it.",
    );
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${creds.accessToken}`,
    "Content-Type": "application/json",
    "User-Agent": "tokenscope/0.1",
  };

  const load = await fetchJson<LoadCodeAssistResponse>(LOAD_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ metadata: { ideType: "GEMINI_CLI" } }),
  });

  const project = projectIdFromLoad(load);
  const plan = tierFromLoad(load);

  const quota = await fetchJson<RetrieveUserQuotaResponse>(QUOTA_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(project ? { project } : {}),
  });

  const windows = parseGeminiQuotaBuckets(quota);

  const base = {
    provider: "gemini" as const,
    category: "subscription" as const,
    account: {
      id: "gemini-cli-oauth",
      label: "Gemini CLI",
      plan: plan ?? "OAuth",
    },
    fetchedAt: new Date().toISOString(),
    windows,
    raw: {
      source: "cloudcode-pa.googleapis.com",
      project_id: project ?? null,
      plan: plan ?? null,
      bucket_count: windows.length,
    },
  };

  if (windows.length === 0) {
    return {
      ...base,
      status: "unavailable",
      message: "Gemini CLI returned no quota buckets.",
    };
  }

  return { ...base, status: "ok" };
}

export async function fetchGeminiSnapshots(): Promise<ProviderSnapshot[]> {
  try {
    return [await fetchGeminiSnapshot()];
  } catch (error) {
    return [snapshotFromError("gemini", error)];
  }
}
