import type { ProviderSnapshot } from "@/lib/providers/types";
import type { TokenUsageEvent } from "./types";

export function extractVertexTokenEvents(
  snapshots: ProviderSnapshot[],
  now = new Date(),
): TokenUsageEvent[] {
  const events: TokenUsageEvent[] = [];
  const monthKey = now.toISOString().slice(0, 7);
  const date = now.toISOString().slice(0, 10);

  for (const snap of snapshots) {
    if (snap.provider !== "vertexai" || snap.status !== "ok") continue;
    const inTok = Number(snap.raw.total_input_tokens_30d ?? 0);
    const outTok = Number(snap.raw.total_output_tokens_30d ?? 0);
    const spend = Number(snap.raw.estimated_spend_usd_30d ?? 0);
    if (inTok + outTok === 0) continue;

    const note = snap.windows.find((w) => w.id === "vertex-tokens-30d")?.note;
    const modelsMatch = note?.match(/Models:\s*(.+)$/);
    const models = modelsMatch?.[1]
      ? modelsMatch[1].split(",").map((m) => m.trim()).filter(Boolean)
      : ["gemini-2.5-flash"];

    const share = 1 / models.length;
    for (const model of models) {
      events.push({
        eventKey: `vertexai:${snap.account.id}:${monthKey}:${model}`,
        timestamp: now.toISOString(),
        date,
        provider: "vertexai",
        accountId: snap.account.id,
        projectKey: snap.account.label,
        sessionId: `vertex-${monthKey}`,
        model,
        inputTokens: Math.round(inTok * share),
        outputTokens: Math.round(outTok * share),
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        reasoningTokens: 0,
        reasoningIncludedInOutput: true,
        reportedCostUsd: Math.round(spend * share * 10000) / 10000,
        source: "vertex-cloud-monitoring",
      });
    }
  }

  return events;
}
