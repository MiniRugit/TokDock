import type { ProviderId } from "@/lib/providers/types";

export interface TokenUsageEvent {
  eventKey: string;
  timestamp: string;
  date: string;
  provider: ProviderId;
  accountId: string;
  projectKey: string;
  sessionId: string;
  model: string;
  /** Uncached input tokens (cachedInputTokens already subtracted when source is cumulative). */
  inputTokens: number;
  /** Output tokens (if reasoningIncludedInOutput is true, reasoningTokens are a subset, not additive). */
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  reasoningIncludedInOutput: boolean;
  reportedCostUsd?: number;
  source: string;
}

export interface CollectorCheckpoint {
  sourcePath: string;
  inode: number;
  byteOffset: number;
  lastMtimeMs: number;
}

export interface CollectorRunResult {
  eventsImported: number;
  filesScanned: number;
  sources: Record<string, { events: number; files: number }>;
}

export interface CollectorClientDoc {
  client: string;
  provider: ProviderId;
  logPath: string;
  format: string;
  availableTokens: string[];
  modelIdentification: string;
  sessionIdentification: string;
  projectIdentification: string;
  accountIdentification: string;
  limitations: string;
}
