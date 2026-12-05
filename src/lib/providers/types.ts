export const PROVIDER_IDS = [
  "codex",
  "claude",
  "opencode",
  "opencode-go",
  "antigravity",
  "cursor",
  "openrouter",
  "grok",
  "grok-bot",
  "groq",
  "gemini",
  "apinex",
  "copilot",
  "windsurf",
  "deepseek",
  "openai",
  "anthropic",
  "google-ai-studio",
  "vertexai",
  "nvidia",
  "mistral",
  "moonshot",
  "ollama",
  "elevenlabs",
  "deepinfra",
  "fireworks",
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ProviderCategory = "subscription" | "api_quota";

export type SnapshotStatus =
  | "ok"
  | "auth_expired"
  | "rate_limited"
  | "unavailable"
  | "not_connected"
  | "error";

export type UsageWindowKind =
  | "session_5h"
  | "daily"
  | "weekly"
  | "monthly"
  | "balance"
  | "credits"
  | "review"
  | "custom";

export type UsageWindowUnit =
  | "percent"
  | "usd"
  | "credits"
  | "tokens"
  | "requests"
  | "models";

export type UsageQuality = "measured" | "estimated" | "reported" | "unknown";

export type UsageConfidence = "high" | "medium" | "low";

export interface UsageRange {
  min: number;
  max: number;
}

export interface UsageWindow {
  id: string;
  label: string;
  kind: UsageWindowKind;
  usedPercent?: number;
  remainingPercent?: number;
  used?: number;
  limit?: number;
  remaining?: number;
  unit?: UsageWindowUnit;
  resetsAt?: string;
  limitWindowSeconds?: number;
  quality?: UsageQuality;
  confidence?: UsageConfidence;
  range?: UsageRange;
  source?: string;
  note?: string;
}

export interface ProviderAccount {
  id: string;
  label: string;
  email?: string;
  plan?: string;
}

export interface ProviderSnapshot {
  provider: ProviderId;
  category?: ProviderCategory;
  account: ProviderAccount;
  fetchedAt: string;
  status: SnapshotStatus;
  message?: string;
  windows: UsageWindow[];
  raw: Record<string, string | number | boolean | null>;
}

export class ProviderError extends Error {
  readonly status: SnapshotStatus;

  constructor(status: SnapshotStatus, message: string) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(100, Math.max(0, value));
}

export function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number(value.replace(/[^0-9.-]/g, ""));

    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

export function isoOrUndefined(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const timestamp = Date.parse(value);

  return Number.isNaN(timestamp) ? undefined : new Date(timestamp).toISOString();
}

export function epochToIso(value: number | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const milliseconds = value > 1e12 ? value : value * 1000;
  const timestamp = new Date(milliseconds);

  return Number.isNaN(timestamp.getTime()) ? undefined : timestamp.toISOString();
}
