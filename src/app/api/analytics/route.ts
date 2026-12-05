import { NextResponse } from "next/server";
import { aggregateCostsByProjectAndModel } from "@/lib/analytics/costs";
import { computeDailyBudget, computeWindowPace } from "@/lib/analytics/pacing";
import { providerCache } from "@/lib/providers/snapshot-cache";
import { applyPrivacyMask } from "@/lib/settings/privacy";
import { getSettings } from "@/lib/settings/store";

export async function GET() {
  try {
    const [cache, settings] = await Promise.all([
      providerCache.read(),
      getSettings().catch(() => ({ privacyMode: false })),
    ]);
    const rawSnapshots = Object.values(cache.snapshots).flat();
    const snapshots = settings.privacyMode
      ? rawSnapshots.map(applyPrivacyMask)
      : rawSnapshots;

    const pacing = snapshots.flatMap((snap) =>
      snap.status !== "ok"
        ? []
        : snap.windows.flatMap((w) => {
            const pace = computeWindowPace(w);
            const dailyBudget = computeDailyBudget(w);
            if (!pace && !dailyBudget) return [];
            return [
              {
                provider: snap.provider,
                accountId: snap.account.id,
                accountLabel: snap.account.label,
                windowId: w.id,
                windowLabel: w.label,
                pace,
                dailyBudget,
              },
            ];
          }),
    );

    const costs = await aggregateCostsByProjectAndModel(snapshots);
    return NextResponse.json({ pacing, ...costs });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to compute analytics.",
      },
      { status: 500 },
    );
  }
}
