import { NextResponse } from "next/server";
import { providerCache } from "@/lib/providers/snapshot-cache";
import { providerSnapshotFetchers } from "@/lib/providers";
import type { ProviderId } from "@/lib/providers/types";
import { ProviderError } from "@/lib/providers/types";
import { redactSecrets } from "@/lib/security/redact";
import { applyPrivacyMask } from "@/lib/settings/privacy";
import { getSettings } from "@/lib/settings/store";

interface RouteContext {
  params: Promise<{ provider: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const { provider } = await context.params;
  const known = Object.prototype.hasOwnProperty.call(
    providerSnapshotFetchers,
    provider,
  );
  const fetcher = known
    ? providerSnapshotFetchers[provider as ProviderId]
    : undefined;

  if (!fetcher) {
    return NextResponse.json(
      { error: `Provider ${provider} is not implemented` },
      { status: 404, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const [rawSnapshots, settings] = await Promise.all([
      providerCache.read().then((cache) => cache.snapshots[provider as ProviderId] ?? []),
      getSettings().catch(() => ({ privacyMode: false })),
    ]);
    const snapshots = settings.privacyMode
      ? rawSnapshots.map(applyPrivacyMask)
      : rawSnapshots;
    return NextResponse.json(
      {
        snapshots,
        snapshot: snapshots.length === 1 ? snapshots[0] : undefined,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const status = error instanceof ProviderError ? error.status : "error";
    const message = redactSecrets(
      error instanceof Error ? error.message : "Unexpected provider error",
    );
    return NextResponse.json(
      { error: message, status },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
