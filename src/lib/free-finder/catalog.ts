import type { ProviderId } from "@/lib/providers/types";

export type FreeTaskCategory =
  | "coding"
  | "reasoning"
  | "fast_chat"
  | "long_context"
  | "vision";

export interface FreeModelEntry {
  id: string;
  provider: string;
  providerId?: ProviderId;
  displayName: string;
  modelSlug: string;
  recommendedUse: string;
  accessMode: "api_key" | "local_ollama" | "github_token";
  paymentRequirement: "none" | "card_optional" | "credit_deposit";
  paymentNotes: string;
  zeroCostVerified: boolean;
  localOnly: boolean;
  openAiCompatible: boolean;
  commercialUseAllowed: boolean;
  commercialNotes: string;
  privacySummary: string;
  setupSteps: string;
  rateLimits: {
    rpm?: number;
    tpm?: number;
    rpd?: number;
    notes: string;
  };
  /** Technical specs only (context/modalities) — NOT quality benchmarks. */
  capabilities: {
    contextWindow: number;
    toolCall: boolean;
    vision: boolean;
    reasoning: boolean;
  };
  suitableTasks: FreeTaskCategory[];
  endpointUrl: string;
  docsUrl: string;
}

// Date of the source-backed catalog revision. Do not substitute the runtime date.
export const FREE_LIMITS_VERIFIED_ON = "2026-12-01";

export const FREE_AI_CATALOG: FreeModelEntry[] = [
  {
    id: "gemini-2-5-flash-free",
    provider: "Google AI Studio",
    providerId: "google-ai-studio",
    displayName: "Gemini 2.5 Flash",
    modelSlug: "gemini-2.5-flash",
    recommendedUse: "Fast coding, multimodal vision, and 1M-token document analysis.",
    accessMode: "api_key",
    paymentRequirement: "none",
    paymentNotes: "No credit card required for Free Tier.",
    zeroCostVerified: true,
    localOnly: false,
    openAiCompatible: true,
    commercialUseAllowed: false,
    commercialNotes:
      "Prompts on the free tier may be used to improve Google products.",
    privacySummary: "Cloud (Google AI Studio Free Tier — non-ZDR).",
    setupSteps:
      "1. Create a free API key at aistudio.google.com/apikey. 2. Add it to TokDock API Keys Vault or export GEMINI_API_KEY.",
    rateLimits: {
      rpm: 10,
      tpm: 250_000,
      rpd: 250,
      notes: "10 req/min · 250K tok/min · 250 req/day",
    },
    capabilities: {
      contextWindow: 1_048_576,
      toolCall: true,
      vision: true,
      reasoning: true,
    },
    suitableTasks: ["coding", "fast_chat", "long_context", "vision", "reasoning"],
    endpointUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    docsUrl: "https://ai.google.dev/gemini-api/docs/rate-limits",
  },
  {
    id: "groq-llama-3-3-70b",
    provider: "Groq",
    providerId: "groq",
    displayName: "Llama 3.3 70B Versatile",
    modelSlug: "llama-3.3-70b-versatile",
    recommendedUse: "Ultra-fast interactive chat and lightweight code edits.",
    accessMode: "api_key",
    paymentRequirement: "none",
    paymentNotes: "No credit card required for Developer Free Tier.",
    zeroCostVerified: true,
    localOnly: false,
    openAiCompatible: true,
    commercialUseAllowed: true,
    commercialNotes: "Permitted for prototyping and commercial evaluation within free limits.",
    privacySummary: "Cloud (Groq Developer Tier).",
    setupSteps:
      "1. Generate a free key in console.groq.com. 2. Save it in TokDock API Keys or export GROQ_API_KEY.",
    rateLimits: {
      rpm: 30,
      tpm: 12_000,
      rpd: 1_000,
      notes: "30 req/min · 12K tok/min · 1,000 req/day",
    },
    capabilities: {
      contextWindow: 128_000,
      toolCall: true,
      vision: false,
      reasoning: false,
    },
    suitableTasks: ["coding", "fast_chat"],
    endpointUrl: "https://api.groq.com/openai/v1",
    docsUrl: "https://console.groq.com/docs/rate-limits",
  },
  {
    id: "openrouter-deepseek-r1-free",
    provider: "OpenRouter",
    providerId: "openrouter",
    displayName: "DeepSeek R1 (:free)",
    modelSlug: "deepseek/deepseek-r1:free",
    recommendedUse: "Complex reasoning, debugging root-cause analysis, and planning.",
    accessMode: "api_key",
    paymentRequirement: "credit_deposit",
    paymentNotes: "50 req/day free without deposit; 1,000 req/day with $10+ account credits.",
    zeroCostVerified: true,
    localOnly: false,
    openAiCompatible: true,
    commercialUseAllowed: false,
    commercialNotes: "Upstream :free providers may log prompts for model improvement.",
    privacySummary: "Cloud (:free community route — check upstream provider policy).",
    setupSteps:
      "1. Create an OpenRouter API key at openrouter.ai/keys. 2. Import or save it in TokDock API Keys.",
    rateLimits: {
      rpm: 20,
      rpd: 50,
      notes: "20 req/min · 50 req/day (1,000/day with $10+ balance)",
    },
    capabilities: {
      contextWindow: 163_840,
      toolCall: false,
      vision: false,
      reasoning: true,
    },
    suitableTasks: ["reasoning", "coding"],
    endpointUrl: "https://openrouter.ai/api/v1",
    docsUrl: "https://openrouter.ai/docs/api-reference/limits",
  },
  {
    id: "openrouter-nemotron-ultra-free",
    provider: "OpenRouter",
    providerId: "openrouter",
    displayName: "NVIDIA Nemotron 3 Ultra 550B (:free)",
    modelSlug: "nvidia/nemotron-3-ultra-550b-a55b:free",
    recommendedUse: "Open-weight reasoning and tool-calling coding tasks at $0.",
    accessMode: "api_key",
    paymentRequirement: "credit_deposit",
    paymentNotes: "50 req/day free without deposit; 1,000 req/day with $10+ account credits.",
    zeroCostVerified: true,
    localOnly: false,
    openAiCompatible: true,
    commercialUseAllowed: false,
    commercialNotes: "Free community route via OpenRouter.",
    privacySummary: "Cloud (:free community route).",
    setupSteps:
      "1. Create an OpenRouter API key. 2. Select model slug nvidia/nemotron-3-ultra-550b-a55b:free.",
    rateLimits: {
      rpm: 20,
      rpd: 50,
      notes: "20 req/min · 50 req/day on free tier",
    },
    capabilities: {
      contextWindow: 131_072,
      toolCall: true,
      vision: false,
      reasoning: true,
    },
    suitableTasks: ["coding", "reasoning"],
    endpointUrl: "https://openrouter.ai/api/v1",
    docsUrl: "https://openrouter.ai/models?max_price=0",
  },
  {
    id: "cerebras-qwen-3-32b",
    provider: "Cerebras",
    displayName: "Qwen 3 32B",
    modelSlug: "qwen-3-32b",
    recommendedUse: "High-speed coding and structured reasoning with 1M free tokens/day.",
    accessMode: "api_key",
    paymentRequirement: "none",
    paymentNotes: "No credit card required for Free API tier.",
    zeroCostVerified: true,
    localOnly: false,
    openAiCompatible: true,
    commercialUseAllowed: true,
    commercialNotes: "Free tier API access with 1M daily token allowance.",
    privacySummary: "Cloud (Cerebras Inference API).",
    setupSteps:
      "1. Sign up at cloud.cerebras.ai. 2. Generate an API key and use the OpenAI-compatible base URL.",
    rateLimits: {
      rpm: 30,
      tpm: 60_000,
      rpd: 14_400,
      notes: "30 req/min · 60K tok/min · 1M tok/day",
    },
    capabilities: {
      contextWindow: 65_536,
      toolCall: true,
      vision: false,
      reasoning: true,
    },
    suitableTasks: ["coding", "fast_chat", "reasoning"],
    endpointUrl: "https://api.cerebras.ai/v1",
    docsUrl: "https://inference-docs.cerebras.ai/support/rate-limits",
  },
  {
    id: "cloudflare-workers-ai-free",
    provider: "Cloudflare Workers AI",
    displayName: "Llama 3.1 8B / Qwen 2.5 Coder",
    modelSlug: "@cf/meta/llama-3.1-8b-instruct",
    recommendedUse: "Lightweight edge tasks and automation scripts (10k Neurons/day).",
    accessMode: "api_key",
    paymentRequirement: "card_optional",
    paymentNotes: "10,000 free Neurons/day on Cloudflare Workers Free plan.",
    zeroCostVerified: true,
    localOnly: false,
    openAiCompatible: true,
    commercialUseAllowed: true,
    commercialNotes: "Commercial use allowed under Cloudflare Workers Free terms.",
    privacySummary: "Cloud (Cloudflare edge network).",
    setupSteps:
      "1. Create a Cloudflare API token with Workers AI Read/Run. 2. Use your Account ID endpoint.",
    rateLimits: {
      rpm: 300,
      notes: "10,000 free Neurons/day",
    },
    capabilities: {
      contextWindow: 128_000,
      toolCall: true,
      vision: false,
      reasoning: false,
    },
    suitableTasks: ["fast_chat", "coding"],
    endpointUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    docsUrl: "https://developers.cloudflare.com/workers-ai/platform/pricing/",
  },
  {
    id: "github-models-free",
    provider: "GitHub Models",
    providerId: "copilot",
    displayName: "GitHub Models (GPT-4.1 mini)",
    modelSlug: "gpt-4.1-mini",
    recommendedUse: "Prototyping, PR checks, and multimodal vision with a GitHub PAT.",
    accessMode: "github_token",
    paymentRequirement: "none",
    paymentNotes: "Included free with a GitHub account (no card required).",
    zeroCostVerified: true,
    localOnly: false,
    openAiCompatible: true,
    commercialUseAllowed: false,
    commercialNotes: "Rate-limited prototyping tier; upgrade to Azure AI for production.",
    privacySummary: "Cloud (GitHub / Azure AI inference).",
    setupSteps:
      "1. Create a fine-grained GitHub PAT with models:read scope. 2. Point your OpenAI SDK to models.inference.ai.azure.com.",
    rateLimits: {
      rpm: 15,
      rpd: 150,
      notes: "15 req/min · 150 req/day (Low tier)",
    },
    capabilities: {
      contextWindow: 128_000,
      toolCall: true,
      vision: true,
      reasoning: false,
    },
    suitableTasks: ["coding", "fast_chat", "vision"],
    endpointUrl: "https://models.inference.ai.azure.com",
    docsUrl: "https://docs.github.com/en/github-models/prototyping-with-ai-models",
  },
  {
    id: "ollama-local-qwen-coder",
    provider: "Ollama (Local)",
    providerId: "ollama",
    displayName: "Qwen 2.5 Coder 14B (Local)",
    modelSlug: "qwen2.5-coder:14b",
    recommendedUse: "100% private offline coding, refactoring, and zero-cost subagents.",
    accessMode: "local_ollama",
    paymentRequirement: "none",
    paymentNotes: "Completely free, runs locally on your Mac hardware.",
    zeroCostVerified: true,
    localOnly: true,
    openAiCompatible: true,
    commercialUseAllowed: true,
    commercialNotes: "100% local execution, zero API cost, full data privacy.",
    privacySummary: "100% Local — prompts never leave your Mac.",
    setupSteps:
      "1. Install Ollama (ollama.com). 2. Run `ollama pull qwen2.5-coder:14b` and keep Ollama running on 127.0.0.1:11434.",
    rateLimits: {
      notes: "Unlimited (hardware-bound)",
    },
    capabilities: {
      contextWindow: 32_768,
      toolCall: true,
      vision: false,
      reasoning: false,
    },
    suitableTasks: ["coding", "fast_chat"],
    endpointUrl: "http://127.0.0.1:11434/v1",
    docsUrl: "https://ollama.com/library",
  },
];

export function findFreeModels(filter: {
  task?: FreeTaskCategory;
  localOnly?: boolean;
  commercialOnly?: boolean;
  noCardOnly?: boolean;
  provider?: string;
  query?: string;
  requiresVision?: boolean;
  requiresTools?: boolean;
  requiresReasoning?: boolean;
  minContext?: number;
} = {}): FreeModelEntry[] {
  const q = filter.query?.trim().toLowerCase() ?? "";
  return FREE_AI_CATALOG.filter((m) => {
    if (filter.task && !m.suitableTasks.includes(filter.task)) return false;
    if (filter.localOnly && !m.localOnly) return false;
    if (filter.commercialOnly && !m.commercialUseAllowed) return false;
    if (filter.noCardOnly && m.paymentRequirement !== "none") return false;
    if (
      filter.provider &&
      m.provider.toLowerCase() !== filter.provider.toLowerCase()
    ) {
      return false;
    }
    if (
      q &&
      !m.displayName.toLowerCase().includes(q) &&
      !m.provider.toLowerCase().includes(q) &&
      !m.recommendedUse.toLowerCase().includes(q) &&
      !m.modelSlug.toLowerCase().includes(q)
    ) {
      return false;
    }
    if (filter.requiresVision && !m.capabilities.vision) return false;
    if (filter.requiresTools && !m.capabilities.toolCall) return false;
    if (filter.requiresReasoning && !m.capabilities.reasoning) return false;
    if (
      filter.minContext !== undefined &&
      m.capabilities.contextWindow < filter.minContext
    ) {
      return false;
    }
    return true;
  });
}
