import { queryTokenUsage } from "@/lib/collector";
import { queryHistory } from "@/lib/history/store";
import { PROVIDER_IDS, type ProviderId } from "@/lib/providers/types";
import { maskEmail } from "@/lib/settings/privacy";
import { getSettings } from "@/lib/settings/store";
import { localRangeCutoffIso, type RoiRange } from "@/lib/subscriptions/roi";
import { errorResponse, json } from "@/app/api/keys/utils";

const VALID_RANGES = new Set<RoiRange>(["today", "7d", "month", "year", "all"]);

function parseRange(rangeParam: string | null, daysParam: string | null): RoiRange {
  if (rangeParam && VALID_RANGES.has(rangeParam as RoiRange)) {
    return rangeParam as RoiRange;
  }
  if (rangeParam === "30d") return "month";
  if (daysParam === "1") return "today";
  if (daysParam === "30") return "month";
  if (daysParam === "365") return "year";
  return "7d";
}

function daysForRange(range: RoiRange, daysParam: string | null): number {
  if (daysParam) {
    const parsed = Number(daysParam);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 365) {
      return Math.floor(parsed);
    }
  }
  switch (range) {
    case "today":
      return 1;
    case "7d":
      return 7;
    case "month":
      return 30;
    case "year":
    case "all":
      return 365;
  }
}

function localBucketKey(isoTimestamp: string, byHour: boolean): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return byHour ? `${day} ${pad(d.getHours())}:00` : day;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("mode")?.trim() === "tokens" ? "tokens" : "quota";
  const providerParam = url.searchParams.get("provider")?.trim();
  const rangeParam = url.searchParams.get("range")?.trim() ?? null;
  const daysParam = url.searchParams.get("days")?.trim() ?? null;

  let provider: ProviderId | undefined;
  if (providerParam && providerParam !== "all") {
    if (!(PROVIDER_IDS as readonly string[]).includes(providerParam)) {
      return errorResponse("Invalid provider filter", 400);
    }
    provider = providerParam as ProviderId;
  }

  if (daysParam && !rangeParam) {
    const parsed = Number(daysParam);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 365) {
      return errorResponse("days must be between 1 and 365", 400);
    }
  }

  const range = parseRange(rangeParam, daysParam);

  try {
    if (mode === "tokens") {
      const cutoffIso = localRangeCutoffIso(range);
      const events = await queryTokenUsage({
        sinceIso: cutoffIso,
        provider,
      });
      const byHour = range === "today";
      const buckets = new Map<
        string,
        { bucket: string; tokens: number; input: number; output: number; cached: number; events: number }
      >();
      let totalTokens = 0;

      for (const ev of events) {
        const key = localBucketKey(ev.timestamp, byHour);
        const evTokens =
          ev.inputTokens +
          ev.cachedInputTokens +
          ev.cacheWriteTokens +
          ev.outputTokens;
        totalTokens += evTokens;
        const row = buckets.get(key) ?? {
          bucket: key,
          tokens: 0,
          input: 0,
          output: 0,
          cached: 0,
          events: 0,
        };
        row.tokens += evTokens;
        row.input += ev.inputTokens;
        row.output += ev.outputTokens;
        row.cached += ev.cachedInputTokens + ev.cacheWriteTokens;
        row.events += 1;
        buckets.set(key, row);
      }

      const series = Array.from(buckets.values()).sort((a, b) =>
        a.bucket.localeCompare(b.bucket),
      );
      return json({
        mode: "tokens",
        range,
        series,
        totalTokens,
        totalEvents: events.length,
        observedRange:
          events.length > 0
            ? {
                earliest: events[0].timestamp,
                latest: events[events.length - 1].timestamp,
              }
            : null,
      });
    }

    const days = daysForRange(range, daysParam);
    const [rawPoints, settings] = await Promise.all([
      queryHistory({ provider, days }),
      getSettings().catch(() => ({ privacyMode: false })),
    ]);

    const points = rawPoints.map((p) => {
      const remainingPercent =
        typeof p.usedPercent === "number"
          ? Math.max(0, Math.round(100 - p.usedPercent))
          : undefined;
      if (!settings.privacyMode) {
        return { ...p, remainingPercent };
      }
      return {
        ...p,
        remainingPercent,
        accountLabel: p.accountLabel.includes("@")
          ? maskEmail(p.accountLabel)
          : p.provider === "vertexai"
            ? "GCP Project (masked)"
            : p.accountLabel,
        used: p.unit === "usd" ? undefined : p.used,
        limit: p.unit === "usd" ? undefined : p.limit,
        remaining: p.unit === "usd" ? undefined : p.remaining,
      };
    });

    return json({
      mode: "quota",
      range,
      points,
      observedRange:
        points.length > 0
          ? {
              earliest: points[0].timestamp,
              latest: points[points.length - 1].timestamp,
            }
          : null,
    });
  } catch {
    return errorResponse("Failed to load usage history", 500);
  }
}
