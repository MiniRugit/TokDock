import { fetchJson } from "@/lib/providers/http";
import type { ProviderId } from "@/lib/providers/types";

export type ProviderStatusIndicator =
  | "none"
  | "minor"
  | "major"
  | "critical"
  | "maintenance"
  | "unknown";

export interface ProviderOutageStatus {
  provider: ProviderId;
  name: string;
  statusPageUrl: string;
  indicator: ProviderStatusIndicator;
  description: string;
  updatedAt?: string;
  degraded: boolean;
}

const STATUS_SOURCES: Array<{
  provider: ProviderId;
  name: string;
  baseUrl: string;
}> = [
  { provider: "codex", name: "OpenAI / Codex", baseUrl: "https://status.openai.com" },
  { provider: "claude", name: "Anthropic / Claude", baseUrl: "https://status.claude.com" },
  { provider: "cursor", name: "Cursor", baseUrl: "https://status.cursor.com" },
  { provider: "copilot", name: "GitHub Copilot", baseUrl: "https://www.githubstatus.com" },
  { provider: "deepseek", name: "DeepSeek", baseUrl: "https://status.deepseek.com" },
  { provider: "groq", name: "Groq", baseUrl: "https://status.groq.com" },
  { provider: "openrouter", name: "OpenRouter", baseUrl: "https://status.openrouter.ai" },
  { provider: "grok", name: "xAI / Grok", baseUrl: "https://status.x.ai" },
];

interface StatuspageResponse {
  page?: { updated_at?: string };
  status?: { indicator?: string; description?: string };
}

const CACHE_TTL_MS = 5 * 60 * 1000;
let cached: { expiresAt: number; items: ProviderOutageStatus[] } | undefined;

export function parseStatuspagePayload(
  provider: ProviderId,
  name: string,
  baseUrl: string,
  payload: unknown,
): ProviderOutageStatus {
  const data = (payload && typeof payload === "object"
    ? payload
    : {}) as StatuspageResponse;
  const rawIndicator = data.status?.indicator?.trim().toLowerCase() ?? "unknown";
  const indicator: ProviderStatusIndicator =
    rawIndicator === "none" ||
    rawIndicator === "minor" ||
    rawIndicator === "major" ||
    rawIndicator === "critical" ||
    rawIndicator === "maintenance"
      ? rawIndicator
      : "unknown";

  return {
    provider,
    name,
    statusPageUrl: baseUrl,
    indicator,
    description:
      data.status?.description?.trim() ||
      (indicator === "none" ? "All Systems Operational" : "Status unavailable"),
    updatedAt: data.page?.updated_at,
    degraded:
      indicator === "minor" ||
      indicator === "major" ||
      indicator === "critical" ||
      indicator === "maintenance",
  };
}

export async function fetchAllProviderStatuses(
  forceRefresh = false,
): Promise<ProviderOutageStatus[]> {
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const settled = await Promise.all(
    STATUS_SOURCES.map(async (src): Promise<ProviderOutageStatus> => {
      try {
        const payload = await fetchJson<StatuspageResponse>(
          `${src.baseUrl}/api/v2/status.json`,
          { timeoutMs: 4_000 },
        );
        return parseStatuspagePayload(
          src.provider,
          src.name,
          src.baseUrl,
          payload,
        );
      } catch {
        return {
          provider: src.provider,
          name: src.name,
          statusPageUrl: src.baseUrl,
          indicator: "unknown",
          description: "Status feed unreachable",
          degraded: false,
        };
      }
    }),
  );

  cached = { expiresAt: Date.now() + CACHE_TTL_MS, items: settled };
  return settled;
}
