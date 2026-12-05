import { NextRequest, NextResponse } from "next/server";
import { errorMessage, errorResponse, errorStatus, json } from "@/app/api/keys/utils";
import {
  computeProjectAnalytics,
  exportPublicProjectMarkdown,
} from "@/lib/analytics/projects";
import { ensureTokenUsageCollected } from "@/lib/collector";
import { getSettings } from "@/lib/settings/store";

export async function GET(req: NextRequest) {
  try {
    const settings = await getSettings();
    const sp = req.nextUrl.searchParams;
    const days = Math.min(3650, Math.max(1, Number(sp.get("days") ?? "30") || 30));
    const sanitizedPublic =
      sp.get("public") === "true" || settings.privacyMode;
    const format = sp.get("format") ?? "json";

    await ensureTokenUsageCollected();
    const report = await computeProjectAnalytics({ days, sanitizedPublic });
    if (format === "markdown") {
      return new NextResponse(exportPublicProjectMarkdown(report), {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="tokenscope-projects-${days}d.md"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return json({ ...report, privacyMode: settings.privacyMode });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}
