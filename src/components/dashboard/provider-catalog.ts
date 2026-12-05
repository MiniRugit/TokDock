import type { ProviderCategory, ProviderId } from "@/lib/providers/types";

export interface ProviderCatalogEntry {
  id: ProviderId;
  name: string;
  category: ProviderCategory;
  note: string;
  setupNote: string;
}

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  // Subscriptions
  {
    id: "codex",
    name: "Codex",
    category: "subscription",
    note: "ChatGPT subscription 5h and weekly usage reported by the Codex backend.",
    setupNote: "Sign in with Codex CLI to generate ~/.codex/auth.json.",
  },
  {
    id: "claude",
    name: "Claude",
    category: "subscription",
    note: "Claude Code OAuth 5h and weekly usage. Tokens are never refreshed here.",
    setupNote: "Run Claude Code to authenticate via OAuth.",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    category: "subscription",
    note: "Cloud Code 5h and weekly quota via local Antigravity token or agy CLI.",
    setupNote: "Sign in to Antigravity or run agy CLI (1.1.11+).",
  },
  {
    id: "cursor",
    name: "Cursor",
    category: "subscription",
    note: "Local Cursor session in state.vscdb and stored Cursor API keys.",
    setupNote: "Open Cursor once or add a Cursor API key in API Keys.",
  },
  {
    id: "opencode",
    name: "OpenCode Zen Free",
    category: "subscription",
    note: "Measured local requests from opencode.db plus an IP-scoped estimate.",
    setupNote: "Run OpenCode once to create the local database.",
  },
  {
    id: "opencode-go",
    name: "OpenCode Go",
    category: "subscription",
    note: "5h rolling, weekly, and monthly quota windows from OpenCode Go.",
    setupNote: "Set OPENCODE_GO_API_KEY or add an OpenCode Go key in API Keys.",
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    category: "subscription",
    note: "Cloud Code quota buckets via ~/.gemini/oauth_creds.json.",
    setupNote: "Sign in with Gemini CLI (~/.gemini/oauth_creds.json).",
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    category: "subscription",
    note: "Monthly Copilot entitlement and remaining quota via gh CLI or token.",
    setupNote: "Run `gh auth login`, set GITHUB_TOKEN, or add a Copilot token in API Keys.",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    category: "subscription",
    note: "Local Windsurf state.vscdb prompt/flow credits (no cookie scraping).",
    setupNote: "Open Windsurf on this Mac to populate its local state database.",
  },
  {
    id: "grok-bot",
    name: "Grok Bot",
    category: "subscription",
    note: "Grok Bot included usage via local secrets or Cursor API keys.",
    setupNote: "Sign in to Grok Bot, open Cursor, or add a Cursor API key.",
  },

  // API Quotas & Credits
  {
    id: "openrouter",
    name: "OpenRouter",
    category: "api_quota",
    note: "Key limits, USD credits, spending, and free-model daily requests.",
    setupNote: "Set OPENROUTER_API_KEY, sign in with OpenCode, or add keys in API Keys.",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    category: "api_quota",
    note: "Account balance (USD/CNY, granted vs topped-up) and available models.",
    setupNote: "Set DEEPSEEK_API_KEY or add DeepSeek keys in API Keys.",
  },
  {
    id: "apinex",
    name: "APInex",
    category: "api_quota",
    note: "Prepaid USD balance, reserved funds, RPM plan, and available models.",
    setupNote: "Set APINEX_API_KEY, configure ~/.config/apinex/config.json, or add keys in API Keys.",
  },
  {
    id: "moonshot",
    name: "Moonshot",
    category: "api_quota",
    note: "Available USD balance, cash balance, and voucher balance.",
    setupNote: "Set MOONSHOT_API_KEY or add Moonshot keys in API Keys.",
  },
  {
    id: "ollama",
    name: "Ollama",
    category: "api_quota",
    note: "Local Ollama daemon installed models and active VRAM-loaded models.",
    setupNote: "Start Ollama locally on 127.0.0.1:11434 (or set OLLAMA_HOST).",
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    category: "subscription",
    note: "Monthly character quota, remaining credits, tier, and reset countdown.",
    setupNote: "Set ELEVENLABS_API_KEY or add ElevenLabs keys in API Keys.",
  },
  {
    id: "deepinfra",
    name: "DeepInfra",
    category: "api_quota",
    note: "Available USD balance and accessible inference models.",
    setupNote: "Set DEEPINFRA_API_KEY or add DeepInfra keys in API Keys.",
  },
  {
    id: "fireworks",
    name: "Fireworks AI",
    category: "api_quota",
    note: "API key validation and available serverless/inference models.",
    setupNote: "Set FIREWORKS_API_KEY or add Fireworks keys in API Keys.",
  },
  {
    id: "openai",
    name: "OpenAI API",
    category: "api_quota",
    note: "30d organization costs & tokens for Admin keys; model validation for standard keys.",
    setupNote: "Set OPENAI_ADMIN_KEY / OPENAI_API_KEY or add OpenAI keys in API Keys.",
  },
  {
    id: "anthropic",
    name: "Anthropic API",
    category: "api_quota",
    note: "30d organization cost & token reports for Admin keys; models for standard keys.",
    setupNote: "Set ANTHROPIC_ADMIN_KEY / ANTHROPIC_API_KEY or add Anthropic keys in API Keys.",
  },
  {
    id: "grok",
    name: "xAI Grok",
    category: "api_quota",
    note: "Prepaid team balance for Management keys (+ Team ID); models for standard keys.",
    setupNote: "Set XAI_MANAGEMENT_KEY + XAI_TEAM_ID, XAI_API_KEY, or add keys in API Keys.",
  },
  {
    id: "vertexai",
    name: "Vertex AI",
    category: "api_quota",
    note: "Google Cloud Monitoring consumer_quota usage & limits for aiplatform.",
    setupNote: "Run `gcloud auth application-default login` and set a GCP project.",
  },
  {
    id: "groq",
    name: "Groq",
    category: "api_quota",
    note: "Available models and response x-ratelimit-* headers from Groq API.",
    setupNote: "Set GROQ_API_KEY, configure ~/.config/groq/config.json, or add keys in API Keys.",
  },
  {
    id: "google-ai-studio",
    name: "Google AI Studio",
    category: "api_quota",
    note: "API key validation & available models (no public quota endpoint exists).",
    setupNote: "Set GEMINI_API_KEY / GOOGLE_API_KEY or add keys in API Keys.",
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    category: "api_quota",
    note: "API key validation & available models (NVIDIA exposes no public credit API).",
    setupNote: "Set NVIDIA_API_KEY or add NVIDIA keys in API Keys.",
  },
  {
    id: "mistral",
    name: "Mistral",
    category: "api_quota",
    note: "API key validation & available models via api.mistral.ai.",
    setupNote: "Set MISTRAL_API_KEY or add Mistral keys in API Keys.",
  },
];
