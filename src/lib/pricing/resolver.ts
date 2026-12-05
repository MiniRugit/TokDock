import type { PricingEntry, PricingMode, ResolvedModel } from "./types";

const PROVIDER_PREFIXES = [
  "openrouter/",
  "openai/",
  "anthropic/",
  "google/",
  "x-ai/",
  "xai/",
  "vertex/",
  "vertex_ai/",
  "bedrock/",
  "bedrock_mantle/",
  "azure/",
  "azure_ai/",
  "nvidia_nim/",
  "nvidia/",
  "deepseek/",
  "perplexity/openai/",
  "perplexity/google/",
  "perplexity/",
  "nebius/",
  "fireworks_ai/",
  "models/",
];

const REGION_PREFIXES = ["us.", "eu.", "global.", "au.", "ap."];

/**
 * Explicitly documented aliases only. Never guess dynamic routers like `codex-auto-review`.
 */
const DOCUMENTED_ALIASES: Record<string, string> = {
  "gemini-4-argon-trial": "gemini-4-argon",
  "claude-sonnet-5-5-low": "claude-sonnet-5-5",
  "claude-sonnet-5-5-medium": "claude-sonnet-5-5",
  "claude-sonnet-5-5-high": "claude-sonnet-5-5",
  "claude-opus-5-5-low": "claude-opus-5-5",
  "claude-opus-5-5-medium": "claude-opus-5-5",
  "claude-opus-5-5-high": "claude-opus-5-5",
  "gemini-3.8-flash-low": "gemini-3.8-flash",
  "gemini-3.8-flash-medium": "gemini-3.8-flash",
  "gemini-3.8-flash-high": "gemini-3.8-flash",
  "gemini-3.8-flash-n": "gemini-3.8-flash",
  "gemini-3.1-pro-preview": "gemini-3.1-pro",
};

const OPAQUE_UNKNOWN_PATTERNS = [
  /^codex-auto-review$/i,
  /^model_placeholder_/i,
  /^auto$/i,
  /^unknown$/i,
];

function extractModeAndBase(raw: string): {
  base: string;
  mode: PricingMode;
} {
  let base = raw.trim();
  let mode: PricingMode = "standard";

  if (/:free$/i.test(base) || /-free$/i.test(base)) {
    mode = "free";
    base = base.replace(/(:free|-free)$/i, "");
  } else if (/:fast$/i.test(base) || /-fast$/i.test(base)) {
    mode = "fast";
    base = base.replace(/(:fast|-fast)$/i, "");
  } else if (/:flex$/i.test(base) || /-flex$/i.test(base)) {
    mode = "flex";
    base = base.replace(/(:flex|-flex)$/i, "");
  } else if (/:priority$/i.test(base) || /-priority$/i.test(base)) {
    mode = "priority";
    base = base.replace(/(:priority|-priority)$/i, "");
  } else if (/:batch$/i.test(base) || /-batch$/i.test(base)) {
    mode = "batch";
    base = base.replace(/(:batch|-batch)$/i, "");
  }

  return { base, mode };
}

function stripHostAndVersion(id: string): {
  stripped: string;
  servingProvider?: string;
} {
  let current = id.trim();
  let servingProvider: string | undefined;

  for (const prefix of PROVIDER_PREFIXES) {
    if (current.toLowerCase().startsWith(prefix)) {
      servingProvider = prefix.replace(/\/$/, "");
      current = current.slice(prefix.length);
      break;
    }
  }

  for (const reg of REGION_PREFIXES) {
    if (current.toLowerCase().startsWith(reg)) {
      current = current.slice(reg.length);
      break;
    }
  }

  // Strip provider dot prefix like `anthropic.claude-sonnet-5`
  if (/^(anthropic|openai|google|meta|deepseek)\./i.test(current)) {
    const dot = current.indexOf(".");
    servingProvider = servingProvider ?? current.slice(0, dot).toLowerCase();
    current = current.slice(dot + 1);
  }

  // Strip bracketed context note [1m], Bedrock -v1:0, dated suffixes, reasoning effort
  current = current
    .replace(/\[1m\]$/i, "")
    .replace(/-v\d+:\d+$/i, "")
    .replace(/-\d{8}$/, "")
    .replace(/-\d{4}-\d{2}-\d{2}$/, "")
    .replace(/@\d{4}-\d{2}-\d{2}$/, "")
    .replace(/-(latest|default)$/i, "");

  return { stripped: current, servingProvider };
}

export function resolveModelId(
  originalModelId: string,
  entries: Record<string, PricingEntry>,
  overrides: Record<string, PricingEntry> = {},
): ResolvedModel {
  const trimmed = originalModelId.trim();
  const lower = trimmed.toLowerCase();

  // 1. User overrides always take highest precedence
  if (overrides[trimmed]) {
    return {
      originalModelId,
      normalizedModelId: trimmed,
      matchedKey: trimmed,
      mode: overrides[trimmed].isFree ? "free" : "standard",
      reliability: "user_override",
      entry: overrides[trimmed],
      reason: "Matched explicit user override",
    };
  }
  const lowerOverrideKey = Object.keys(overrides).find(
    (k) => k.toLowerCase() === lower,
  );
  if (lowerOverrideKey) {
    return {
      originalModelId,
      normalizedModelId: lowerOverrideKey,
      matchedKey: lowerOverrideKey,
      mode: overrides[lowerOverrideKey].isFree ? "free" : "standard",
      reliability: "user_override",
      entry: overrides[lowerOverrideKey],
      reason: "Matched case-insensitive user override",
    };
  }

  // 2. Refuse to guess dynamic routers / internal placeholders
  if (OPAQUE_UNKNOWN_PATTERNS.some((re) => re.test(trimmed))) {
    return {
      originalModelId,
      normalizedModelId: trimmed,
      mode: "standard",
      reliability: "unknown",
      reason: "Internal or dynamic router model ID without public rate",
    };
  }

  // 3. Explicit free tier (`:free` or `-free`) -> $0.00 Free (never "unknown")
  const { base: modeBase, mode } = extractModeAndBase(trimmed);
  if (mode === "free") {
    return {
      originalModelId,
      normalizedModelId: modeBase,
      matchedKey: trimmed,
      mode: "free",
      reliability: "verified_alias",
      entry: {
        modelKey: trimmed,
        source: entries[trimmed]?.source ?? "openrouter",
        verifiedAt: "2026-12-01",
        effectiveFrom: "2025-01-01",
        inputPerMillionUsd: 0,
        outputPerMillionUsd: 0,
        isFree: true,
      },
      reason: "Explicit free-tier suffix (:free / -free)",
    };
  }

  // 4. Exact match in catalog
  if (entries[trimmed]) {
    return {
      originalModelId,
      normalizedModelId: trimmed,
      matchedKey: trimmed,
      mode,
      reliability:
        entries[trimmed].source === "official" ||
        entries[trimmed].source === "litellm"
          ? "official_exact"
          : "verified_alias",
      entry: entries[trimmed],
      reason: `Exact catalog match (${entries[trimmed].source})`,
    };
  }

  // 5. Exact case-insensitive match
  const exactCi = Object.keys(entries).find((k) => k.toLowerCase() === lower);
  if (exactCi) {
    return {
      originalModelId,
      normalizedModelId: exactCi,
      matchedKey: exactCi,
      mode,
      reliability: "official_exact",
      entry: entries[exactCi],
      reason: `Case-insensitive exact match (${entries[exactCi].source})`,
    };
  }

  // 6. Strip provider/region/date/mode suffixes conservatively
  const { stripped, servingProvider } = stripHostAndVersion(modeBase);
  const strippedLower = stripped.toLowerCase();

  if (entries[stripped]) {
    return {
      originalModelId,
      normalizedModelId: stripped,
      matchedKey: stripped,
      servingProvider,
      mode,
      reliability: "verified_alias",
      entry: entries[stripped],
      reason: `Normalized provider/version suffix -> ${stripped}`,
    };
  }

  const strippedCi = Object.keys(entries).find(
    (k) => k.toLowerCase() === strippedLower,
  );
  if (strippedCi) {
    return {
      originalModelId,
      normalizedModelId: strippedCi,
      matchedKey: strippedCi,
      servingProvider,
      mode,
      reliability: "verified_alias",
      entry: entries[strippedCi],
      reason: `Normalized provider/version suffix -> ${strippedCi}`,
    };
  }

  // 7. Documented alias table (e.g. -low/-medium/-high reasoning tiers, -trial)
  const aliased = DOCUMENTED_ALIASES[strippedLower];
  if (aliased && entries[aliased]) {
    return {
      originalModelId,
      normalizedModelId: aliased,
      matchedKey: aliased,
      servingProvider,
      mode,
      reliability: "documented_estimate",
      entry: entries[aliased],
      reason: `Documented variant alias ${stripped} -> ${aliased}`,
    };
  }

  // 8. Strip reasoning-effort suffix (-minimal/-low/-medium/-high/-xhigh/-thinking) ONLY if base matches exactly
  const effortStripped = strippedLower.replace(
    /-(minimal|low|medium|high|xhigh|extra-low|extra-high|thinking|non-reasoning|reasoning)$/i,
    "",
  );
  if (effortStripped !== strippedLower) {
    const effortMatch = Object.keys(entries).find(
      (k) => k.toLowerCase() === effortStripped,
    );
    if (effortMatch) {
      return {
        originalModelId,
        normalizedModelId: effortMatch,
        matchedKey: effortMatch,
        servingProvider,
        mode,
        reliability: "documented_estimate",
        entry: entries[effortMatch],
        reason: `Reasoning/effort variant -> ${effortMatch}`,
      };
    }
  }

  return {
    originalModelId,
    normalizedModelId: stripped,
    servingProvider,
    mode,
    reliability: "unknown",
    reason: "No verified pricing entry found",
  };
}
