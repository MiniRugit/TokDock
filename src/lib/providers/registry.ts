import { fetchAnthropicApiSnapshots } from "./anthropic-api";
import { fetchAntigravitySnapshots } from "./antigravity";
import { fetchApinexSnapshots } from "./apinex";
import { fetchClaudeSnapshot } from "./claude";
import { fetchCodexSnapshot } from "./codex";
import { fetchCopilotSnapshots } from "./copilot";
import { fetchCursorSnapshots } from "./cursor";
import { fetchDeepInfraSnapshots } from "./deepinfra";
import { fetchDeepSeekSnapshots } from "./deepseek";
import { fetchElevenLabsSnapshots } from "./elevenlabs";
import { fetchFireworksSnapshots } from "./fireworks";
import { fetchGeminiSnapshots } from "./gemini";
import { fetchGoogleAiStudioSnapshots } from "./google-ai-studio";
import { fetchGrokBotSnapshots } from "./grok-bot";
import { fetchGroqSnapshots } from "./groq";
import { fetchMistralSnapshots } from "./mistral";
import { fetchMoonshotSnapshots } from "./moonshot";
import { fetchNvidiaSnapshots } from "./nvidia";
import { fetchOllamaSnapshots } from "./ollama";
import { fetchOpenAiApiSnapshots } from "./openai-api";
import { fetchOpenCodeFreeSnapshot } from "./opencode-free";
import { fetchOpenCodeGoSnapshots } from "./opencode-go";
import { fetchOpenRouterSnapshots } from "./openrouter";
import type {
  ProviderCategory,
  ProviderId,
  ProviderSnapshot,
} from "./types";
import { snapshotFromError } from "./utils";
import { fetchVertexAiSnapshots } from "./vertexai";
import { fetchWindsurfSnapshots } from "./windsurf";
import { fetchXaiGrokSnapshots } from "./xai-grok";

export interface ProviderPlugin {
  id: ProviderId;
  name: string;
  category: ProviderCategory;
  supportsMultiAccount: boolean;
  statusPageUrl?: string;
  fetchSnapshots: () => Promise<ProviderSnapshot[]>;
}

export class ProviderRegistry {
  private readonly plugins = new Map<ProviderId, ProviderPlugin>();

  register(plugin: ProviderPlugin): this {
    this.plugins.set(plugin.id, plugin);
    return this;
  }

  get(id: ProviderId): ProviderPlugin | undefined {
    return this.plugins.get(id);
  }

  has(id: ProviderId): boolean {
    return this.plugins.has(id);
  }

  list(): ProviderPlugin[] {
    return [...this.plugins.values()];
  }

  async fetch(id: ProviderId): Promise<ProviderSnapshot[]> {
    const plugin = this.plugins.get(id);
    if (!plugin) {
      throw new Error(`Provider plugin not registered: ${id}`);
    }
    return plugin.fetchSnapshots();
  }
}

export function createDefaultProviderRegistry(): ProviderRegistry {
  const registry = new ProviderRegistry();

  const builtins: ProviderPlugin[] = [
    {
      id: "codex",
      name: "Codex",
      category: "subscription",
      supportsMultiAccount: false,
      statusPageUrl: "https://status.openai.com",
      fetchSnapshots: async () => {
        try {
          return [await fetchCodexSnapshot()];
        } catch (error) {
          return [snapshotFromError("codex", error)];
        }
      },
    },
    {
      id: "claude",
      name: "Claude",
      category: "subscription",
      supportsMultiAccount: false,
      statusPageUrl: "https://status.claude.com",
      fetchSnapshots: async () => {
        try {
          return [await fetchClaudeSnapshot()];
        } catch (error) {
          return [snapshotFromError("claude", error)];
        }
      },
    },
    {
      id: "opencode",
      name: "OpenCode",
      category: "subscription",
      supportsMultiAccount: false,
      fetchSnapshots: async () => {
        try {
          return [await fetchOpenCodeFreeSnapshot()];
        } catch (error) {
          return [snapshotFromError("opencode", error)];
        }
      },
    },
    {
      id: "opencode-go",
      name: "OpenCode Go",
      category: "subscription",
      supportsMultiAccount: true,
      fetchSnapshots: fetchOpenCodeGoSnapshots,
    },
    {
      id: "antigravity",
      name: "Antigravity",
      category: "subscription",
      supportsMultiAccount: true,
      fetchSnapshots: fetchAntigravitySnapshots,
    },
    {
      id: "cursor",
      name: "Cursor",
      category: "subscription",
      supportsMultiAccount: true,
      statusPageUrl: "https://status.cursor.com",
      fetchSnapshots: fetchCursorSnapshots,
    },
    {
      id: "openrouter",
      name: "OpenRouter",
      category: "api_quota",
      supportsMultiAccount: true,
      statusPageUrl: "https://status.openrouter.ai",
      fetchSnapshots: fetchOpenRouterSnapshots,
    },
    {
      id: "grok",
      name: "xAI Grok",
      category: "api_quota",
      supportsMultiAccount: true,
      statusPageUrl: "https://status.x.ai",
      fetchSnapshots: fetchXaiGrokSnapshots,
    },
    {
      id: "grok-bot",
      name: "Grok Bot",
      category: "subscription",
      supportsMultiAccount: true,
      statusPageUrl: "https://status.cursor.com",
      fetchSnapshots: fetchGrokBotSnapshots,
    },
    {
      id: "groq",
      name: "Groq",
      category: "api_quota",
      supportsMultiAccount: true,
      statusPageUrl: "https://status.groq.com",
      fetchSnapshots: fetchGroqSnapshots,
    },
    {
      id: "gemini",
      name: "Gemini CLI",
      category: "subscription",
      supportsMultiAccount: true,
      fetchSnapshots: fetchGeminiSnapshots,
    },
    {
      id: "apinex",
      name: "APInex",
      category: "api_quota",
      supportsMultiAccount: true,
      fetchSnapshots: fetchApinexSnapshots,
    },
    {
      id: "copilot",
      name: "GitHub Copilot",
      category: "subscription",
      supportsMultiAccount: true,
      statusPageUrl: "https://www.githubstatus.com",
      fetchSnapshots: fetchCopilotSnapshots,
    },
    {
      id: "windsurf",
      name: "Windsurf",
      category: "subscription",
      supportsMultiAccount: false,
      fetchSnapshots: fetchWindsurfSnapshots,
    },
    {
      id: "deepseek",
      name: "DeepSeek",
      category: "api_quota",
      supportsMultiAccount: true,
      statusPageUrl: "https://status.deepseek.com",
      fetchSnapshots: fetchDeepSeekSnapshots,
    },
    {
      id: "openai",
      name: "OpenAI API",
      category: "api_quota",
      supportsMultiAccount: true,
      statusPageUrl: "https://status.openai.com",
      fetchSnapshots: fetchOpenAiApiSnapshots,
    },
    {
      id: "anthropic",
      name: "Anthropic API",
      category: "api_quota",
      supportsMultiAccount: true,
      statusPageUrl: "https://status.claude.com",
      fetchSnapshots: fetchAnthropicApiSnapshots,
    },
    {
      id: "google-ai-studio",
      name: "Google AI Studio",
      category: "api_quota",
      supportsMultiAccount: true,
      fetchSnapshots: fetchGoogleAiStudioSnapshots,
    },
    {
      id: "vertexai",
      name: "Vertex AI",
      category: "api_quota",
      supportsMultiAccount: true,
      fetchSnapshots: fetchVertexAiSnapshots,
    },
    {
      id: "nvidia",
      name: "NVIDIA NIM",
      category: "api_quota",
      supportsMultiAccount: true,
      fetchSnapshots: fetchNvidiaSnapshots,
    },
    {
      id: "mistral",
      name: "Mistral",
      category: "api_quota",
      supportsMultiAccount: true,
      fetchSnapshots: fetchMistralSnapshots,
    },
    {
      id: "moonshot",
      name: "Moonshot",
      category: "api_quota",
      supportsMultiAccount: true,
      fetchSnapshots: fetchMoonshotSnapshots,
    },
    {
      id: "ollama",
      name: "Ollama",
      category: "api_quota",
      supportsMultiAccount: false,
      fetchSnapshots: fetchOllamaSnapshots,
    },
    {
      id: "elevenlabs",
      name: "ElevenLabs",
      category: "subscription",
      supportsMultiAccount: true,
      fetchSnapshots: fetchElevenLabsSnapshots,
    },
    {
      id: "deepinfra",
      name: "DeepInfra",
      category: "api_quota",
      supportsMultiAccount: true,
      fetchSnapshots: fetchDeepInfraSnapshots,
    },
    {
      id: "fireworks",
      name: "Fireworks AI",
      category: "api_quota",
      supportsMultiAccount: true,
      fetchSnapshots: fetchFireworksSnapshots,
    },
  ];

  for (const plugin of builtins) {
    registry.register(plugin);
  }

  return registry;
}

export const defaultProviderRegistry = createDefaultProviderRegistry();
