export const KEY_PROVIDER_IDS = [
  "openrouter",
  "opencode-zen",
  "opencode-go",
  "cursor",
  "grok",
  "grok-bot",
  "claude",
  "codex",
  "groq",
  "gemini",
  "apinex",
  "deepseek",
  "openai",
  "anthropic",
  "google-ai-studio",
  "nvidia",
  "mistral",
  "moonshot",
  "copilot",
  "antigravity",
  "elevenlabs",
  "deepinfra",
  "fireworks",
] as const;

export type KeyProviderId = (typeof KEY_PROVIDER_IDS)[number];

export type KeyRole = "api" | "management";

export type KeyValidationStatus =
  | "valid"
  | "invalid"
  | "unsupported"
  | "error";

export type KeyMetadataValue = string | number | boolean | null;

export type KeyMetadata = Record<string, KeyMetadataValue>;

export interface EncryptedSecret {
  v: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface StoredKey {
  id: string;
  provider: KeyProviderId;
  label: string;
  role: KeyRole;
  accountId?: string;
  email?: string;
  keyHash?: string;
  fingerprint: string;
  createdAt: string;
  updatedAt: string;
  lastRotatedAt?: string;
  lastValidatedAt?: string;
  lastValidationStatus?: KeyValidationStatus;
  lastValidationMessage?: string;
  expiresAt?: string;
  metadata: KeyMetadata;
  secret: EncryptedSecret;
}

export interface KeySummary {
  id: string;
  provider: KeyProviderId;
  label: string;
  role: KeyRole;
  accountId?: string;
  email?: string;
  keyHash?: string;
  fingerprint: string;
  createdAt: string;
  updatedAt: string;
  lastRotatedAt?: string;
  lastValidatedAt?: string;
  lastValidationStatus?: KeyValidationStatus;
  lastValidationMessage?: string;
  expiresAt?: string;
  metadata: KeyMetadata;
}

export interface KeyUsageWindow {
  id: string;
  label: string;
  kind?: "daily" | "weekly" | "monthly" | "balance" | "credits" | "custom";
  used?: number;
  limit?: number;
  remaining?: number;
  usedPercent?: number;
  remainingPercent?: number;
  unit?: "percent" | "usd" | "credits" | "requests";
  resetsAt?: string;
  note?: string;
}

export interface KeyUsageResult {
  quality: "measured" | "estimated" | "reported" | "unknown";
  source: string;
  checkedAt: string;
  windows: KeyUsageWindow[];
  note?: string;
}

export interface KeyValidationResult {
  status: KeyValidationStatus;
  message?: string;
  checkedAt: string;
  accountId?: string;
  email?: string;
  usage?: KeyUsageResult;
}

export interface KeyCapabilities {
  create: boolean;
  revoke: boolean;
  rotate: boolean;
  validate: boolean;
  usage: boolean;
  usageQuality?: KeyUsageResult["quality"];
}

export interface CreateKeyInput {
  provider: KeyProviderId;
  label: string;
  secret: string;
  role?: KeyRole;
  accountId?: string;
  email?: string;
  expiresAt?: string;
  metadata?: KeyMetadata;
}

export interface ProvisionKeyInput {
  provider: "openrouter";
  label: string;
  limit?: number;
  limitReset?: "daily" | "weekly" | "monthly";
  expiresAt?: string;
  includeByokInLimit?: boolean;
  managementKeyId?: string;
}

export interface ProvisionKeyResult {
  key: KeySummary;
  secret: string;
}

export interface RotateKeyResult extends ProvisionKeyResult {
  revokedOld: boolean;
  warning?: string;
}

export interface CreatedRemoteKey {
  secret: string;
  keyHash?: string;
  accountId?: string;
  email?: string;
  expiresAt?: string;
  metadata?: KeyMetadata;
}

export interface ProviderKeyAdapter {
  provider: KeyProviderId;
  name: string;
  capabilities: KeyCapabilities;
  validate(secret: string, key?: StoredKey): Promise<KeyValidationResult>;
  usage?(secret: string, key?: StoredKey): Promise<KeyUsageResult>;
  create?(
    managementSecret: string,
    input: ProvisionKeyInput,
  ): Promise<CreatedRemoteKey>;
  revoke?(managementSecret: string, key: StoredKey): Promise<void>;
}
