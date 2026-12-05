import {
  ProviderError,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

interface OllamaTagsResponse {
  models?: Array<{ name?: string; size?: number }>;
}

interface OllamaPsResponse {
  models?: Array<{ name?: string; size_vram?: number }>;
}

export function parseOllamaStatus(
  tags: OllamaTagsResponse,
  ps?: OllamaPsResponse,
): UsageWindow[] {
  const installedCount = Array.isArray(tags.models) ? tags.models.length : 0;
  const loadedCount = Array.isArray(ps?.models) ? ps.models.length : 0;
  const loadedNames = (ps?.models ?? [])
    .map((m) => m.name)
    .filter((n): n is string => Boolean(n))
    .slice(0, 4);

  const windows: UsageWindow[] = [
    {
      id: "ollama-installed",
      label: "Installed local models",
      kind: "custom",
      used: installedCount,
      unit: "models",
      quality: "reported",
      confidence: "high",
      source: "Ollama local daemon",
      note:
        loadedCount > 0
          ? `${loadedCount} loaded in memory (${loadedNames.join(", ")})`
          : "0 models currently loaded in memory",
    },
  ];

  return windows;
}

function resolveOllamaBaseUrl(): string {
  const configured = process.env.OLLAMA_HOST?.trim();
  if (!configured) return "http://127.0.0.1:11434";
  try {
    const parsed = new URL(
      configured.startsWith("http") ? configured : `http://${configured}`,
    );
    if (
      parsed.hostname !== "127.0.0.1" &&
      parsed.hostname !== "localhost" &&
      parsed.hostname !== "::1"
    ) {
      return "http://127.0.0.1:11434";
    }
    return parsed.origin;
  } catch {
    return "http://127.0.0.1:11434";
  }
}

export async function fetchOllamaSnapshots(): Promise<ProviderSnapshot[]> {
  const baseUrl = resolveOllamaBaseUrl();
  try {
    const tagsRes = await fetch(`${baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(2_500),
    });
    if (!tagsRes.ok) {
      throw new ProviderError(
        "unavailable",
        `Ollama daemon returned HTTP ${tagsRes.status}`,
      );
    }
    const tags = (await tagsRes.json()) as OllamaTagsResponse;

    let ps: OllamaPsResponse | undefined;
    try {
      const psRes = await fetch(`${baseUrl}/api/ps`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (psRes.ok) {
        ps = (await psRes.json()) as OllamaPsResponse;
      }
    } catch {
      // /api/ps is optional on older Ollama releases
    }

    const windows = parseOllamaStatus(tags, ps);
    return [
      {
        provider: "ollama",
        category: "api_quota",
        account: {
          id: "ollama-local",
          label: "Ollama Local",
          plan: "Local",
        },
        fetchedAt: new Date().toISOString(),
        status: "ok",
        windows,
        raw: {
          source: baseUrl,
          installed_models: Array.isArray(tags.models) ? tags.models.length : 0,
          loaded_models: Array.isArray(ps?.models) ? ps.models.length : 0,
        },
      },
    ];
  } catch (error) {
    const code = (error as { cause?: { code?: string }; code?: string })?.cause
      ?.code;
    if (
      code === "ECONNREFUSED" ||
      (error instanceof Error && /ECONNREFUSED|fetch failed/i.test(error.message))
    ) {
      return [
        notConnectedSnapshot(
          "ollama",
          "Ollama local daemon not running on 127.0.0.1:11434.",
        ),
      ];
    }
    return [snapshotFromError("ollama", error)];
  }
}
