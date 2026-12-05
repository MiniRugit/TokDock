import { NextRequest } from "next/server";
import { errorMessage, errorResponse, errorStatus, json } from "@/app/api/keys/utils";
import type { FreeTaskCategory } from "@/lib/free-finder/catalog";
import { providerCache } from "@/lib/providers/snapshot-cache";
import { recommendRoute, type RoutingStrategy } from "@/lib/router/engine";

const VALID_TASKS = new Set<FreeTaskCategory>([
  "coding",
  "reasoning",
  "fast_chat",
  "long_context",
  "vision",
]);
const VALID_STRATEGIES = new Set<RoutingStrategy>([
  "free_first",
  "subscription_first",
  "best_quality",
  "balanced",
  "privacy_first",
]);

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const rawTask = (sp.get("task") ?? "coding") as FreeTaskCategory;
    const rawStrat = (sp.get("strategy") ?? "balanced") as RoutingStrategy;
    const cache = await providerCache.read();
    const result = await recommendRoute({
      snapshots: Object.values(cache.snapshots).flat(),
      task: VALID_TASKS.has(rawTask) ? rawTask : "coding",
      strategy: VALID_STRATEGIES.has(rawStrat) ? rawStrat : "balanced",
      requiresVision: sp.get("vision") === "true",
      requiresTools: sp.get("tools") === "true",
      strictZeroCost: sp.get("zeroCost") === "true",
    });
    return json({ ...result, snapshotUpdatedAt: cache.dataUpdatedAt });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}
