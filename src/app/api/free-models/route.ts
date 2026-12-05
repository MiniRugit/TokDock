import { NextRequest } from "next/server";
import { errorMessage, errorResponse, errorStatus, json } from "@/app/api/keys/utils";
import { findFreeModels, type FreeTaskCategory } from "@/lib/free-finder/catalog";
import { providerCache } from "@/lib/providers/snapshot-cache";

const VALID_TASKS = new Set<FreeTaskCategory>([
  "coding",
  "reasoning",
  "fast_chat",
  "long_context",
  "vision",
]);

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const rawTask = sp.get("task") as FreeTaskCategory | null;
    const task = rawTask && VALID_TASKS.has(rawTask) ? rawTask : undefined;
    const models = findFreeModels({
      task,
      localOnly: sp.get("localOnly") === "true",
      commercialOnly: sp.get("commercialOnly") === "true",
      noCardOnly: sp.get("noCardOnly") === "true",
      provider: sp.get("provider") || undefined,
      query: sp.get("q") || undefined,
      requiresVision: sp.get("vision") === "true",
      requiresTools: sp.get("tools") === "true",
      requiresReasoning: sp.get("reasoning") === "true",
    });

    const cache = await providerCache.read();
    const connectedProviders = Object.entries(cache.snapshots)
      .filter(([, snapshots]) => snapshots.some((snapshot) => snapshot.status === "ok"))
      .map(([id]) => id);

    return json({ models, count: models.length, connectedProviders });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}
