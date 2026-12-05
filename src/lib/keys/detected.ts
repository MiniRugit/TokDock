import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { listOAuthAccounts } from "@/lib/auth/oauth-accounts";
import { maskEmail } from "@/lib/settings/privacy";
import { createKey, listKeySummaries } from "./service";
import type { KeyProviderId, KeySummary } from "./types";

export interface DetectedCredentialItem {
  id: string;
  category: "env_api_key" | "local_adc" | "local_cli" | "oauth_session";
  provider: string;
  label: string;
  source: string;
  status: "ready" | "imported";
  canImportToVault: boolean;
  envVarName?: string;
}

const ENV_KEY_CANDIDATES: Array<{
  envVar: string;
  provider: KeyProviderId;
  providerName: string;
}> = [
  { envVar: "OPENROUTER_API_KEY", provider: "openrouter", providerName: "OpenRouter" },
  { envVar: "OPENAI_API_KEY", provider: "openai", providerName: "OpenAI" },
  { envVar: "ANTHROPIC_API_KEY", provider: "anthropic", providerName: "Anthropic" },
  { envVar: "GEMINI_API_KEY", provider: "gemini", providerName: "Gemini / Google AI Studio" },
  { envVar: "GOOGLE_API_KEY", provider: "gemini", providerName: "Gemini / Google AI Studio" },
  { envVar: "GROQ_API_KEY", provider: "groq", providerName: "Groq" },
  { envVar: "DEEPSEEK_API_KEY", provider: "deepseek", providerName: "DeepSeek" },
  { envVar: "XAI_API_KEY", provider: "grok", providerName: "xAI Grok" },
  { envVar: "MOONSHOT_API_KEY", provider: "moonshot", providerName: "Moonshot" },
  { envVar: "FIREWORKS_API_KEY", provider: "fireworks", providerName: "Fireworks" },
];

export async function listDetectedLocalCredentials(options: {
  privacyMode?: boolean;
} = {}): Promise<{
  detectedApiAccounts: DetectedCredentialItem[];
  oauthAccounts: DetectedCredentialItem[];
}> {
  const vaultKeys = await listKeySummaries().catch(() => []);
  const vaultProviders = new Set(vaultKeys.map((k) => k.provider));

  const detectedApiAccounts: DetectedCredentialItem[] = [];

  for (const item of ENV_KEY_CANDIDATES) {
    const val = process.env[item.envVar];
    if (typeof val === "string" && val.trim().length > 0) {
      const alreadyImported = vaultProviders.has(item.provider);
      detectedApiAccounts.push({
        id: `env:${item.envVar}`,
        category: "env_api_key",
        provider: item.providerName,
        label: `${item.providerName} (${item.envVar})`,
        source: `Environment variable (${item.envVar})`,
        status: alreadyImported ? "imported" : "ready",
        canImportToVault: !alreadyImported,
        envVarName: item.envVar,
      });
    }
  }

  // Check gcloud Application Default Credentials (Vertex AI)
  const adcPath =
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    join(homedir(), ".config", "gcloud", "application_default_credentials.json");
  if (existsSync(adcPath)) {
    detectedApiAccounts.push({
      id: "adc:vertexai",
      category: "local_adc",
      provider: "Vertex AI (GCP)",
      label: "Google Cloud Application Default Credentials",
      source: "gcloud CLI / ADC",
      status: "ready",
      canImportToVault: false,
    });
  }

  // Local CLI & desktop auth sessions (presence-only check; never reads or exposes secrets)
  const localCliChecks: Array<{
    id: string;
    provider: string;
    label: string;
    path: string;
    source: string;
  }> = [
    {
      id: "cli:codex",
      provider: "Codex (OpenAI)",
      label: "Codex CLI local session",
      path: join(homedir(), ".codex", "auth.json"),
      source: "~/.codex/auth.json",
    },
    {
      id: "cli:gemini",
      provider: "Gemini CLI",
      label: "Gemini CLI OAuth credentials",
      path: join(homedir(), ".gemini", "oauth_creds.json"),
      source: "~/.gemini/oauth_creds.json",
    },
    {
      id: "cli:opencode",
      provider: "OpenCode",
      label: "OpenCode local database/session",
      path: join(homedir(), ".local", "share", "opencode", "opencode.db"),
      source: "~/.local/share/opencode/opencode.db",
    },
    {
      id: "cli:copilot",
      provider: "GitHub Copilot",
      label: "GitHub CLI (gh) session",
      path: join(homedir(), ".config", "gh", "hosts.yml"),
      source: "~/.config/gh/hosts.yml",
    },
  ];
  for (const cli of localCliChecks) {
    if (existsSync(cli.path)) {
      detectedApiAccounts.push({
        id: cli.id,
        category: "local_cli",
        provider: cli.provider,
        label: cli.label,
        source: cli.source,
        status: "ready",
        canImportToVault: false,
      });
    }
  }

  // OAuth accounts (stored in encrypted Keychain/oauth-accounts, separate from API Keys Vault)
  const oauthAccounts: DetectedCredentialItem[] = [];
  for (const prov of ["antigravity", "grok-bot"] as const) {
    const accounts = await listOAuthAccounts(prov).catch(() => []);
    for (const acc of accounts) {
      const rawLabel = acc.email ?? acc.label;
      const safeLabel = options.privacyMode
        ? rawLabel.includes("@")
          ? maskEmail(rawLabel)
          : `${rawLabel.slice(0, 2)}***`
        : rawLabel;
      oauthAccounts.push({
        id: `oauth:${prov}:${acc.id}`,
        category: "oauth_session",
        provider: prov === "antigravity" ? "Antigravity" : "Grok Bot",
        label: safeLabel,
        source: "Encrypted OAuth (Keychain)",
        status: "ready",
        canImportToVault: false,
      });
    }
  }

  return { detectedApiAccounts, oauthAccounts };
}

export async function importDetectedEnvKeyToVault(
  envVarName: string,
): Promise<KeySummary> {
  const candidate = ENV_KEY_CANDIDATES.find((c) => c.envVar === envVarName);
  if (!candidate) {
    throw new Error(`Unsupported environment variable: ${envVarName}`);
  }
  const secret = process.env[candidate.envVar];
  if (!secret || !secret.trim()) {
    throw new Error(`Environment variable ${candidate.envVar} is not set`);
  }
  return createKey({
    provider: candidate.provider,
    label: `${candidate.providerName} (Imported from ${candidate.envVar})`,
    secret: secret.trim(),
    role: "api",
  });
}
