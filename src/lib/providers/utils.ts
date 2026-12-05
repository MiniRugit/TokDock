import {
  ProviderError,
  type ProviderCategory,
  type ProviderId,
  type ProviderSnapshot,
  type SnapshotStatus,
} from "./types";

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  codex: "Codex",
  claude: "Claude",
  opencode: "OpenCode",
  "opencode-go": "OpenCode Go",
  antigravity: "Antigravity",
  cursor: "Cursor",
  openrouter: "OpenRouter",
  grok: "xAI Grok",
  "grok-bot": "Grok Bot",
  groq: "Groq",
  gemini: "Gemini CLI",
  apinex: "APInex",
  copilot: "GitHub Copilot",
  windsurf: "Windsurf",
  deepseek: "DeepSeek",
  openai: "OpenAI API",
  anthropic: "Anthropic API",
  "google-ai-studio": "Google AI Studio",
  vertexai: "Vertex AI",
  nvidia: "NVIDIA NIM",
  mistral: "Mistral",
  moonshot: "Moonshot",
  ollama: "Ollama",
  elevenlabs: "ElevenLabs",
  deepinfra: "DeepInfra",
  fireworks: "Fireworks AI",
};

export const PROVIDER_CATEGORIES: Record<ProviderId, ProviderCategory> = {
  codex: "subscription",
  claude: "subscription",
  opencode: "subscription",
  "opencode-go": "subscription",
  antigravity: "subscription",
  cursor: "subscription",
  "grok-bot": "subscription",
  gemini: "subscription",
  copilot: "subscription",
  windsurf: "subscription",
  openrouter: "api_quota",
  grok: "api_quota",
  groq: "api_quota",
  apinex: "api_quota",
  deepseek: "api_quota",
  openai: "api_quota",
  anthropic: "api_quota",
  "google-ai-studio": "api_quota",
  vertexai: "api_quota",
  nvidia: "api_quota",
  mistral: "api_quota",
  moonshot: "api_quota",
  ollama: "api_quota",
  elevenlabs: "subscription",
  deepinfra: "api_quota",
  fireworks: "api_quota",
};

export function errorSnapshot(
  provider: ProviderId,
  status: SnapshotStatus,
  message: string,
  account?: { id: string; label: string; email?: string; plan?: string },
): ProviderSnapshot {
  return {
    provider,
    category: PROVIDER_CATEGORIES[provider],
    account:
      account ?? {
        id: `${provider}-unknown`,
        label: PROVIDER_LABELS[provider],
      },
    fetchedAt: new Date().toISOString(),
    status,
    message,
    windows: [],
    raw: {},
  };
}

export function notConnectedSnapshot(
  provider: ProviderId,
  message: string,
): ProviderSnapshot {
  return errorSnapshot(provider, "not_connected", message);
}

export function snapshotFromError(
  provider: ProviderId,
  error: unknown,
  account?: { id: string; label: string; email?: string; plan?: string },
): ProviderSnapshot {
  if (error instanceof ProviderError) {
    return errorSnapshot(provider, error.status, error.message, account);
  }

  return errorSnapshot(
    provider,
    "error",
    error instanceof Error ? error.message : "Unexpected provider error",
    account,
  );
}
