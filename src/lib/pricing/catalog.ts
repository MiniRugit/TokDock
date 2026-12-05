import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  atomicWritePrivateFile,
  ensurePrivateDir,
  readSmallFileNoFollow,
  resolveDataDir,
} from "@/lib/security/fs";
import { safeHttpsRequest } from "@/lib/security/outbound";
import type { CatalogStatus, PricingEntry, PricingSnapshot } from "./types";

const MAX_RATE_PER_MILLION_USD = 500; // Guard against corrupted/malicious pricing outliers

export const pricingEntrySchema = z.object({
  modelKey: z.string().min(1).max(200),
  source: z.enum([
    "official",
    "litellm",
    "models_dev",
    "openrouter",
    "documented_override",
    "user_override",
  ]),
  verifiedAt: z.string().min(4).max(40),
  effectiveFrom: z.string().min(4).max(40),
  inputPerMillionUsd: z.number().finite().min(0).max(MAX_RATE_PER_MILLION_USD),
  cachedInputPerMillionUsd: z
    .number()
    .finite()
    .min(0)
    .max(MAX_RATE_PER_MILLION_USD)
    .optional(),
  cacheWrite5mPerMillionUsd: z
    .number()
    .finite()
    .min(0)
    .max(MAX_RATE_PER_MILLION_USD)
    .optional(),
  cacheWrite1hPerMillionUsd: z
    .number()
    .finite()
    .min(0)
    .max(MAX_RATE_PER_MILLION_USD)
    .optional(),
  outputPerMillionUsd: z.number().finite().min(0).max(MAX_RATE_PER_MILLION_USD),
  reasoningPerMillionUsd: z
    .number()
    .finite()
    .min(0)
    .max(MAX_RATE_PER_MILLION_USD)
    .optional(),
  longContextThresholdTokens: z.number().int().positive().optional(),
  longContextInputPerMillionUsd: z
    .number()
    .finite()
    .min(0)
    .max(MAX_RATE_PER_MILLION_USD)
    .optional(),
  longContextOutputPerMillionUsd: z
    .number()
    .finite()
    .min(0)
    .max(MAX_RATE_PER_MILLION_USD)
    .optional(),
  fastMultiplier: z.number().finite().positive().max(20).optional(),
  priorityMultiplier: z.number().finite().positive().max(20).optional(),
  batchMultiplier: z.number().finite().positive().max(5).optional(),
  isFree: z.boolean().optional(),
  contextWindow: z.number().int().positive().optional(),
  capabilities: z
    .object({
      toolCall: z.boolean().optional(),
      reasoning: z.boolean().optional(),
      vision: z.boolean().optional(),
    })
    .optional(),
});

export const pricingSnapshotSchema = z.object({
  version: z.literal(2),
  updatedAt: z.string().min(4),
  sources: z.record(
    z.string(),
    z.object({
      fetchedAt: z.string(),
      entryCount: z.number().int().nonnegative(),
      ok: z.boolean(),
      error: z.string().optional(),
    }),
  ),
  entries: z.record(z.string(), pricingEntrySchema),
});

const overridesFileSchema = z.record(z.string(), pricingEntrySchema);

function bundledEntry(
  modelKey: string,
  input: number,
  output: number,
  opts: Partial<PricingEntry> = {},
): PricingEntry {
  return {
    modelKey,
    source: opts.source ?? "official",
    verifiedAt: "2026-12-01",
    effectiveFrom: opts.effectiveFrom ?? "2025-01-01",
    inputPerMillionUsd: input,
    outputPerMillionUsd: output,
    cachedInputPerMillionUsd: opts.cachedInputPerMillionUsd,
    cacheWrite5mPerMillionUsd: opts.cacheWrite5mPerMillionUsd,
    cacheWrite1hPerMillionUsd: opts.cacheWrite1hPerMillionUsd,
    longContextThresholdTokens: opts.longContextThresholdTokens,
    longContextInputPerMillionUsd: opts.longContextInputPerMillionUsd,
    longContextOutputPerMillionUsd: opts.longContextOutputPerMillionUsd,
    contextWindow: opts.contextWindow,
    isFree: opts.isFree ?? (input === 0 && output === 0),
    capabilities: opts.capabilities,
  };
}

/**
 * Verified offline baseline snapshot (official lists + LiteLLM MIT verified rates).
 */
export function getBundledBaselineEntries(): Record<string, PricingEntry> {
  const list: PricingEntry[] = [
    // OpenAI / Codex 2025-2026
    bundledEntry("gpt-6.2-sol", 2.0, 10.0, {
      source: "litellm",
      effectiveFrom: "2026-09-01",
      cachedInputPerMillionUsd: 0.1,
      cacheWrite5mPerMillionUsd: 2.5,
      contextWindow: 922_000,
    }),
    bundledEntry("gpt-6.1-sol", 2.0, 10.0, {
      source: "litellm",
      effectiveFrom: "2026-09-01",
      cachedInputPerMillionUsd: 0.1,
      cacheWrite5mPerMillionUsd: 2.5,
      contextWindow: 922_000,
    }),
    bundledEntry("gpt-6.2-astra", 8.0, 40.0, {
      source: "litellm",
      effectiveFrom: "2026-09-01",
      cachedInputPerMillionUsd: 0.4,
      cacheWrite5mPerMillionUsd: 10.0,
      contextWindow: 922_000,
    }),
    bundledEntry("gpt-5.6-luna", 0.2, 1.2, {
      source: "litellm",
      effectiveFrom: "2026-06-01",
      cachedInputPerMillionUsd: 0.02,
      cacheWrite5mPerMillionUsd: 0.25,
      contextWindow: 922_000,
    }),
    bundledEntry("gpt-5.6-terra", 2.0, 12.0, {
      source: "litellm",
      effectiveFrom: "2026-06-01",
      cachedInputPerMillionUsd: 0.2,
      cacheWrite5mPerMillionUsd: 2.5,
      contextWindow: 922_000,
    }),
    bundledEntry("gpt-5.4", 2.5, 15.0, {
      effectiveFrom: "2026-01-01",
      cachedInputPerMillionUsd: 0.25,
      contextWindow: 1_000_000,
    }),
    bundledEntry("gpt-5.3-codex", 1.75, 14.0, {
      effectiveFrom: "2026-01-01",
      cachedInputPerMillionUsd: 0.175,
    }),
    bundledEntry("gpt-5", 1.25, 10.0, {
      effectiveFrom: "2025-08-01",
      cachedInputPerMillionUsd: 0.125,
    }),
    bundledEntry("gpt-4.1", 2.0, 8.0, {
      effectiveFrom: "2025-04-01",
      cachedInputPerMillionUsd: 0.5,
    }),
    bundledEntry("o3", 2.0, 8.0, {
      effectiveFrom: "2025-04-01",
      cachedInputPerMillionUsd: 0.5,
    }),
    bundledEntry("o4-mini", 1.1, 4.4, {
      effectiveFrom: "2025-04-01",
      cachedInputPerMillionUsd: 0.275,
    }),
    // Anthropic 2025-2026
    bundledEntry("claude-sonnet-5", 2.0, 10.0, {
      source: "litellm",
      effectiveFrom: "2026-06-01",
      cachedInputPerMillionUsd: 0.2,
      cacheWrite5mPerMillionUsd: 2.5,
      cacheWrite1hPerMillionUsd: 4.0,
      contextWindow: 1_000_000,
    }),
    bundledEntry("claude-sonnet-5-5", 2.0, 10.0, {
      source: "litellm",
      effectiveFrom: "2026-09-01",
      cachedInputPerMillionUsd: 0.1,
      cacheWrite5mPerMillionUsd: 2.5,
      cacheWrite1hPerMillionUsd: 4.0,
      contextWindow: 1_000_000,
    }),
    bundledEntry("claude-opus-5-5", 4.0, 20.0, {
      source: "litellm",
      effectiveFrom: "2026-09-01",
      cachedInputPerMillionUsd: 0.2,
      cacheWrite5mPerMillionUsd: 5.0,
      cacheWrite1hPerMillionUsd: 8.0,
      contextWindow: 1_000_000,
    }),
    bundledEntry("claude-opus-4-6", 5.0, 25.0, {
      effectiveFrom: "2026-01-01",
      cachedInputPerMillionUsd: 0.5,
      cacheWrite5mPerMillionUsd: 6.25,
      cacheWrite1hPerMillionUsd: 10.0,
    }),
    bundledEntry("claude-opus-4-5", 5.0, 25.0, {
      effectiveFrom: "2025-11-01",
      cachedInputPerMillionUsd: 0.5,
      cacheWrite5mPerMillionUsd: 6.25,
      cacheWrite1hPerMillionUsd: 10.0,
    }),
    bundledEntry("claude-sonnet-4-5", 3.0, 15.0, {
      effectiveFrom: "2025-09-01",
      cachedInputPerMillionUsd: 0.3,
      cacheWrite5mPerMillionUsd: 3.75,
      cacheWrite1hPerMillionUsd: 6.0,
      longContextThresholdTokens: 200_000,
      longContextInputPerMillionUsd: 6.0,
      longContextOutputPerMillionUsd: 22.5,
    }),
    bundledEntry("claude-sonnet-4", 3.0, 15.0, {
      effectiveFrom: "2025-05-01",
      cachedInputPerMillionUsd: 0.3,
      cacheWrite5mPerMillionUsd: 3.75,
    }),
    bundledEntry("claude-haiku-4-5", 1.0, 5.0, {
      effectiveFrom: "2025-10-01",
      cachedInputPerMillionUsd: 0.1,
      cacheWrite5mPerMillionUsd: 1.25,
    }),
    // Google / Vertex / Antigravity 2025-2026
    bundledEntry("gemini-4-neon", 3.0, 15.0, {
      source: "litellm",
      effectiveFrom: "2026-09-01",
      cachedInputPerMillionUsd: 0.15,
    }),
    bundledEntry("gemini-4-argon", 2.0, 10.0, {
      source: "litellm",
      effectiveFrom: "2026-09-01",
      cachedInputPerMillionUsd: 0.1,
    }),
    bundledEntry("gemini-4-hydrogen", 1.5, 7.5, {
      source: "litellm",
      effectiveFrom: "2026-09-01",
      cachedInputPerMillionUsd: 0.075,
    }),
    bundledEntry("gemini-3.8-flash", 0.75, 3.75, {
      source: "litellm",
      effectiveFrom: "2026-07-01",
      cachedInputPerMillionUsd: 0.075,
      contextWindow: 1_048_576,
    }),
    bundledEntry("gemini-3.1-pro", 2.0, 12.0, {
      effectiveFrom: "2026-01-01",
      cachedInputPerMillionUsd: 0.2,
      longContextThresholdTokens: 200_000,
      longContextInputPerMillionUsd: 4.0,
      longContextOutputPerMillionUsd: 18.0,
    }),
    bundledEntry("gemini-2.5-pro", 1.25, 10.0, {
      effectiveFrom: "2025-03-01",
      cachedInputPerMillionUsd: 0.125,
      longContextThresholdTokens: 200_000,
      longContextInputPerMillionUsd: 2.5,
      longContextOutputPerMillionUsd: 15.0,
    }),
    bundledEntry("gemini-2.5-flash", 0.3, 2.5, {
      effectiveFrom: "2025-03-01",
      cachedInputPerMillionUsd: 0.03,
    }),
    // xAI
    bundledEntry("grok-4", 3.0, 15.0, {
      effectiveFrom: "2025-07-01",
      cachedInputPerMillionUsd: 0.75,
    }),
    bundledEntry("grok-3", 3.0, 15.0, {
      effectiveFrom: "2025-02-01",
      cachedInputPerMillionUsd: 0.75,
    }),
    bundledEntry("grok-3-mini", 0.3, 0.5, {
      effectiveFrom: "2025-02-01",
      cachedInputPerMillionUsd: 0.075,
    }),
    // DeepSeek
    bundledEntry("deepseek-reasoner", 0.55, 2.19, {
      effectiveFrom: "2025-01-01",
      cachedInputPerMillionUsd: 0.14,
    }),
    bundledEntry("deepseek-chat", 0.27, 1.1, {
      effectiveFrom: "2025-01-01",
      cachedInputPerMillionUsd: 0.07,
    }),
  ];

  const out: Record<string, PricingEntry> = {};
  for (const item of list) {
    out[item.modelKey] = item;
  }
  return out;
}

function snapshotsDir(): string {
  return join(resolveDataDir(), "pricing-snapshots");
}

function latestSnapshotPath(): string {
  return join(snapshotsDir(), "latest.json");
}

function overridesPath(): string {
  return join(resolveDataDir(), "pricing-overrides.json");
}

let cachedCatalog: {
  snapshot: PricingSnapshot;
  overrides: Record<string, PricingEntry>;
  loadedAtMs: number;
  offlineFallback: boolean;
} | null = null;

export function resetPricingCatalogCache(): void {
  cachedCatalog = null;
}

export async function loadUserPricingOverrides(): Promise<
  Record<string, PricingEntry>
> {
  const path = overridesPath();
  if (!existsSync(path)) return {};
  try {
    const raw = await readSmallFileNoFollow(path, 512 * 1024);
    const parsed = overridesFileSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export async function saveUserPricingOverride(
  entry: Omit<PricingEntry, "source" | "verifiedAt" | "effectiveFrom"> & {
    verifiedAt?: string;
    effectiveFrom?: string;
  },
): Promise<PricingEntry> {
  await ensurePrivateDir(resolveDataDir());
  const existing = await loadUserPricingOverrides();
  const validated = pricingEntrySchema.parse({
    ...entry,
    source: "user_override",
    verifiedAt: entry.verifiedAt ?? new Date().toISOString().slice(0, 10),
    effectiveFrom: entry.effectiveFrom ?? "2025-01-01",
  });
  existing[validated.modelKey] = validated;
  await atomicWritePrivateFile(
    overridesPath(),
    JSON.stringify(existing, null, 2),
  );
  resetPricingCatalogCache();
  return validated;
}

export async function loadPricingCatalog(): Promise<{
  snapshot: PricingSnapshot;
  overrides: Record<string, PricingEntry>;
  offlineFallback: boolean;
}> {
  const now = Date.now();
  if (cachedCatalog && now - cachedCatalog.loadedAtMs < 60_000) {
    return cachedCatalog;
  }

  const baseline = getBundledBaselineEntries();
  let snapshot: PricingSnapshot = {
    version: 2,
    updatedAt: "2026-12-01T00:00:00.000Z",
    sources: {
      bundled_official: {
        fetchedAt: "2026-12-01T00:00:00.000Z",
        entryCount: Object.keys(baseline).length,
        ok: true,
      },
    },
    entries: baseline,
  };
  let offlineFallback = true;

  const snapPath = latestSnapshotPath();
  if (existsSync(snapPath)) {
    try {
      const st = await stat(snapPath);
      if (st.size <= 16 * 1024 * 1024) {
        const raw = await readSmallFileNoFollow(snapPath, 16 * 1024 * 1024);
        const parsed = pricingSnapshotSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          snapshot = {
            ...parsed.data,
            entries: { ...baseline, ...parsed.data.entries },
          };
          offlineFallback = false;
        }
      }
    } catch {
      // Corrupt snapshot safely falls back to bundled baseline
    }
  }

  const overrides = await loadUserPricingOverrides();
  cachedCatalog = { snapshot, overrides, loadedAtMs: now, offlineFallback };
  return cachedCatalog;
}

function parseLiteLlmRaw(
  rawJson: unknown,
  fetchedAt: string,
): Record<string, PricingEntry> {
  if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) {
    throw new Error("Invalid LiteLLM JSON structure");
  }
  const out: Record<string, PricingEntry> = {};
  for (const [key, val] of Object.entries(rawJson as Record<string, unknown>)) {
    if (!val || typeof val !== "object" || key === "sample_spec") continue;
    const row = val as Record<string, unknown>;
    const inPerTok = Number(row.input_cost_per_token);
    const outPerTok = Number(row.output_cost_per_token);
    if (!Number.isFinite(inPerTok) || !Number.isFinite(outPerTok)) continue;
    if (inPerTok < 0 || outPerTok < 0) continue;

    const inputPerM = Number((inPerTok * 1_000_000).toFixed(6));
    const outputPerM = Number((outPerTok * 1_000_000).toFixed(6));
    if (
      inputPerM > MAX_RATE_PER_MILLION_USD ||
      outputPerM > MAX_RATE_PER_MILLION_USD
    ) {
      continue;
    }

    const cacheR = Number(row.cache_read_input_token_cost);
    const cacheW = Number(row.cache_creation_input_token_cost);
    const entry: PricingEntry = {
      modelKey: key,
      source: "litellm",
      verifiedAt: fetchedAt.slice(0, 10),
      effectiveFrom: "2025-01-01",
      inputPerMillionUsd: inputPerM,
      outputPerMillionUsd: outputPerM,
      cachedInputPerMillionUsd:
        Number.isFinite(cacheR) && cacheR >= 0
          ? Number((cacheR * 1_000_000).toFixed(6))
          : undefined,
      cacheWrite5mPerMillionUsd:
        Number.isFinite(cacheW) && cacheW >= 0
          ? Number((cacheW * 1_000_000).toFixed(6))
          : undefined,
      contextWindow:
        Number.isFinite(Number(row.max_input_tokens)) &&
        Number(row.max_input_tokens) > 0
          ? Math.round(Number(row.max_input_tokens))
          : undefined,
      isFree: inputPerM === 0 && outputPerM === 0,
    };
    const checked = pricingEntrySchema.safeParse(entry);
    if (checked.success) out[key] = checked.data;
  }
  return out;
}

function parseOpenRouterRaw(
  rawJson: unknown,
  fetchedAt: string,
): Record<string, PricingEntry> {
  const data =
    rawJson &&
    typeof rawJson === "object" &&
    Array.isArray((rawJson as Record<string, unknown>).data)
      ? ((rawJson as Record<string, unknown>).data as Array<Record<string, unknown>>)
      : null;
  if (!data) throw new Error("Invalid OpenRouter models payload");

  const out: Record<string, PricingEntry> = {};
  for (const item of data) {
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const pricing =
      item.pricing && typeof item.pricing === "object"
        ? (item.pricing as Record<string, unknown>)
        : undefined;
    if (!id || !pricing) continue;

    const promptTok = Number(pricing.prompt ?? 0);
    const compTok = Number(pricing.completion ?? 0);
    if (!Number.isFinite(promptTok) || !Number.isFinite(compTok)) continue;
    if (promptTok < 0 || compTok < 0) continue;

    const inputPerM = Number((promptTok * 1_000_000).toFixed(6));
    const outputPerM = Number((compTok * 1_000_000).toFixed(6));
    if (
      inputPerM > MAX_RATE_PER_MILLION_USD ||
      outputPerM > MAX_RATE_PER_MILLION_USD
    ) {
      continue;
    }

    const entry: PricingEntry = {
      modelKey: id,
      source: "openrouter",
      verifiedAt: fetchedAt.slice(0, 10),
      effectiveFrom: "2025-01-01",
      inputPerMillionUsd: inputPerM,
      outputPerMillionUsd: outputPerM,
      contextWindow:
        Number.isFinite(Number(item.context_length)) &&
        Number(item.context_length) > 0
          ? Math.round(Number(item.context_length))
          : undefined,
      isFree: id.endsWith(":free") || (inputPerM === 0 && outputPerM === 0),
    };
    const checked = pricingEntrySchema.safeParse(entry);
    if (checked.success) out[id] = checked.data;
  }
  return out;
}

export async function refreshPricingCatalog(): Promise<CatalogStatus> {
  const fetchedAt = new Date().toISOString();
  const baseline = getBundledBaselineEntries();
  const merged: Record<string, PricingEntry> = { ...baseline };
  const sources: PricingSnapshot["sources"] = {
    bundled_official: {
      fetchedAt,
      entryCount: Object.keys(baseline).length,
      ok: true,
    },
  };

  // 1. LiteLLM (MIT)
  try {
    const res = await safeHttpsRequest(
      "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json",
      {
        timeoutMs: 15_000,
        maxBytes: 12 * 1024 * 1024,
      },
    );
    const parsed = parseLiteLlmRaw(JSON.parse(res.text), fetchedAt);
    Object.assign(merged, parsed);
    sources.litellm = {
      fetchedAt,
      entryCount: Object.keys(parsed).length,
      ok: true,
    };
  } catch (err) {
    sources.litellm = {
      fetchedAt,
      entryCount: 0,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  // 2. OpenRouter public models API
  try {
    const res = await safeHttpsRequest("https://openrouter.ai/api/v1/models", {
      timeoutMs: 15_000,
      maxBytes: 8 * 1024 * 1024,
    });
    const parsed = parseOpenRouterRaw(JSON.parse(res.text), fetchedAt);
    for (const [k, v] of Object.entries(parsed)) {
      if (!merged[k]) merged[k] = v;
    }
    sources.openrouter = {
      fetchedAt,
      entryCount: Object.keys(parsed).length,
      ok: true,
    };
  } catch (err) {
    sources.openrouter = {
      fetchedAt,
      entryCount: 0,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const nextSnapshot: PricingSnapshot = pricingSnapshotSchema.parse({
    version: 2,
    updatedAt: fetchedAt,
    sources,
    entries: merged,
  });

  await ensurePrivateDir(snapshotsDir());
  const stamp = fetchedAt.replace(/[:.]/g, "-");
  await atomicWritePrivateFile(
    join(snapshotsDir(), `snapshot-${stamp}.json`),
    JSON.stringify(nextSnapshot),
  );
  await atomicWritePrivateFile(
    latestSnapshotPath(),
    JSON.stringify(nextSnapshot),
  );

  // Retain last 5 versioned snapshots
  const files = (await readdir(snapshotsDir()))
    .filter((f) => f.startsWith("snapshot-") && f.endsWith(".json"))
    .sort();
  if (files.length > 5) {
    const { unlink } = await import("node:fs/promises");
    for (const old of files.slice(0, files.length - 5)) {
      await unlink(join(snapshotsDir(), old)).catch(() => {});
    }
  }

  resetPricingCatalogCache();
  return getCatalogStatus();
}

export async function getCatalogStatus(): Promise<CatalogStatus> {
  const { snapshot, overrides, offlineFallback } = await loadPricingCatalog();
  return {
    snapshotUpdatedAt: snapshot.updatedAt,
    totalEntries: Object.keys(snapshot.entries).length,
    overrideCount: Object.keys(overrides).length,
    sources: snapshot.sources,
    offlineFallback,
  };
}
