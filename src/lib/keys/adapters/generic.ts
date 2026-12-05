import { errorMessage, keyRequest } from "../http";
import type {
  KeyProviderId,
  KeyValidationResult,
  ProviderKeyAdapter,
} from "../types";

interface ModelValidationOptions {
  provider: KeyProviderId;
  name: string;
  url: string;
  auth: (secret: string) => Record<string, string>;
}

function bearer(secret: string): Record<string, string> {
  return { Authorization: `Bearer ${secret}` };
}

export function modelValidationAdapter(
  options: ModelValidationOptions,
): ProviderKeyAdapter {
  return {
    provider: options.provider,
    name: options.name,
    capabilities: {
      create: false,
      revoke: false,
      rotate: false,
      validate: true,
      usage: false,
    },
    async validate(secret: string): Promise<KeyValidationResult> {
      const checkedAt = new Date().toISOString();
      const response = await keyRequest(options.url, {
        headers: options.auth(secret),
      });

      if ([400, 401, 403].includes(response.status)) {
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
      return {
        status: "valid",
        checkedAt,
        message: `${options.name} key is valid`,
      };
    },
  };
}

export const grokAdapter = modelValidationAdapter({
  provider: "grok",
  name: "Grok (xAI)",
  url: "https://api.x.ai/v1/models",
  auth: bearer,
});

export const codexAdapter = modelValidationAdapter({
  provider: "codex",
  name: "OpenAI (Codex)",
  url: "https://api.openai.com/v1/models",
  auth: bearer,
});

export const claudeAdapter = modelValidationAdapter({
  provider: "claude",
  name: "Anthropic (Claude)",
  url: "https://api.anthropic.com/v1/models",
  auth: (secret) => ({
    "x-api-key": secret,
    "anthropic-version": "2023-06-01",
  }),
});

export const groqAdapter = modelValidationAdapter({
  provider: "groq",
  name: "Groq",
  url: "https://api.groq.com/openai/v1/models",
  auth: bearer,
});

export const geminiAdapter = modelValidationAdapter({
  provider: "gemini",
  name: "Gemini",
  url: "https://generativelanguage.googleapis.com/v1beta/models",
  auth: (secret) => ({ "x-goog-api-key": secret }),
});

export const openaiApiAdapter = modelValidationAdapter({
  provider: "openai",
  name: "OpenAI API",
  url: "https://api.openai.com/v1/models",
  auth: bearer,
});

export const anthropicApiAdapter = modelValidationAdapter({
  provider: "anthropic",
  name: "Anthropic API",
  url: "https://api.anthropic.com/v1/models",
  auth: (secret) => ({
    "x-api-key": secret,
    "anthropic-version": "2023-06-01",
  }),
});

export const googleAiStudioAdapter = modelValidationAdapter({
  provider: "google-ai-studio",
  name: "Google AI Studio",
  url: "https://generativelanguage.googleapis.com/v1beta/models",
  auth: (secret) => ({ "x-goog-api-key": secret }),
});

export const nvidiaAdapter = modelValidationAdapter({
  provider: "nvidia",
  name: "NVIDIA NIM",
  url: "https://integrate.api.nvidia.com/v1/models",
  auth: bearer,
});

export const mistralAdapter = modelValidationAdapter({
  provider: "mistral",
  name: "Mistral",
  url: "https://api.mistral.ai/v1/models",
  auth: bearer,
});

export const antigravityAdapter: ProviderKeyAdapter = {
  provider: "antigravity",
  name: "Antigravity",
  capabilities: {
    create: false,
    revoke: false,
    rotate: false,
    validate: true,
    usage: false,
  },
  async validate(secret: string): Promise<KeyValidationResult> {
    const checkedAt = new Date().toISOString();
    const response = await keyRequest(
      "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ metadata: { ideType: "ANTIGRAVITY" } }),
      },
    );
    if ([400, 401, 403].includes(response.status)) {
      return { status: "invalid", checkedAt, message: errorMessage(response) };
    }
    if (!response.ok) {
      return { status: "error", checkedAt, message: errorMessage(response) };
    }
    return {
      status: "valid",
      checkedAt,
      message: "Antigravity OAuth token is valid",
    };
  },
};
