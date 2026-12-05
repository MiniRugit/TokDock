import type { KeyProviderId, ProviderKeyAdapter } from "../types";
import { apinexAdapter } from "./apinex";
import { copilotAdapter } from "./copilot";
import { cursorAdapter } from "./cursor";
import { deepinfraAdapter } from "./deepinfra";
import { deepseekAdapter } from "./deepseek";
import { elevenlabsAdapter } from "./elevenlabs";
import { fireworksAdapter } from "./fireworks";
import {
  anthropicApiAdapter,
  antigravityAdapter,
  claudeAdapter,
  codexAdapter,
  geminiAdapter,
  googleAiStudioAdapter,
  grokAdapter,
  groqAdapter,
  mistralAdapter,
  nvidiaAdapter,
  openaiApiAdapter,
} from "./generic";
import { grokBotAdapter } from "./grok-bot";
import { moonshotAdapter } from "./moonshot";
import { openCodeGoAdapter, openCodeZenAdapter } from "./opencode";
import { openRouterAdapter } from "./openrouter";

export const keyAdapters: Record<KeyProviderId, ProviderKeyAdapter> = {
  openrouter: openRouterAdapter,
  "opencode-zen": openCodeZenAdapter,
  "opencode-go": openCodeGoAdapter,
  cursor: cursorAdapter,
  grok: grokAdapter,
  "grok-bot": grokBotAdapter,
  claude: claudeAdapter,
  codex: codexAdapter,
  groq: groqAdapter,
  gemini: geminiAdapter,
  apinex: apinexAdapter,
  deepseek: deepseekAdapter,
  openai: openaiApiAdapter,
  anthropic: anthropicApiAdapter,
  "google-ai-studio": googleAiStudioAdapter,
  nvidia: nvidiaAdapter,
  mistral: mistralAdapter,
  moonshot: moonshotAdapter,
  copilot: copilotAdapter,
  antigravity: antigravityAdapter,
  elevenlabs: elevenlabsAdapter,
  deepinfra: deepinfraAdapter,
  fireworks: fireworksAdapter,
};

export const keyProviderCatalog = Object.values(keyAdapters).map((adapter) => ({
  provider: adapter.provider,
  name: adapter.name,
  capabilities: adapter.capabilities,
}));
