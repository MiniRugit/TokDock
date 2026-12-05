import { providerCache } from "@/lib/providers/snapshot-cache";
import { PROVIDER_IDS, type ProviderId } from "@/lib/providers/types";
import { applyPrivacyMask } from "@/lib/settings/privacy";
import { getSettings } from "@/lib/settings/store";

const headers = { "cache-control": "no-store" };

export async function GET(request: Request) {
  const snapshot = await providerCache.read();
  if (new URL(request.url).searchParams.get("stream") !== "1") {
    const { privacyMode } = await getSettings().catch(() => ({ privacyMode: true }));
    const snapshots = privacyMode
      ? Object.fromEntries(Object.entries(snapshot.snapshots).map(([id, entries]) => [
        id, entries.map(applyPrivacyMask),
      ]))
      : snapshot.snapshots;
    return Response.json({ ...snapshot, snapshots, privacyMode }, { headers });
  }

  let dispose: () => void = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const push = (message: string) => {
        // Only a cache revision crosses this stream, never provider data.
        if (controller.desiredSize !== null && controller.desiredSize > 0) {
          controller.enqueue(encoder.encode(message));
        }
      };
      const send = () => push(`data: ${providerCache.view().updatedAt}\n\n`);
      const abort = () => {
        dispose();
        controller.close();
      };
      const unsubscribe = providerCache.subscribe(send);
      dispose = () => {
        unsubscribe();
        request.signal.removeEventListener("abort", abort);
      };
      request.signal.addEventListener("abort", abort, { once: true });
      if (request.signal.aborted) abort();
      else send();
    },
    cancel() { dispose(); },
  });
  return new Response(stream, {
    headers: { ...headers, "content-type": "text/event-stream", "x-accel-buffering": "no" },
  });
}

export async function POST(request: Request) {
  const value = new URL(request.url).searchParams.get("provider") ?? "all";
  if (value !== "all" && !PROVIDER_IDS.includes(value as ProviderId)) {
    return Response.json({ error: "Unknown provider" }, { status: 400, headers });
  }
  await providerCache.read();
  await providerCache.refresh(value as ProviderId | "all");
  return Response.json({ updatedAt: providerCache.view().updatedAt }, { headers });
}
