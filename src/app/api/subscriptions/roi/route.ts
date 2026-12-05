import { NextRequest, NextResponse } from "next/server";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
} from "@/app/api/keys/utils";
import { ensureTokenUsageCollected } from "@/lib/collector";
import { getSettings } from "@/lib/settings/store";
import {
  computeRoiReport,
  exportRoiCsv,
  type RoiRange,
} from "@/lib/subscriptions/roi";

const VALID_RANGES = new Set<RoiRange>(["today", "7d", "month", "year", "all"]);

export async function GET(req: NextRequest) {
  try {
    const settings = await getSettings();
    const rawRange = (req.nextUrl.searchParams.get("range") ?? "month") as RoiRange;
    const range: RoiRange = VALID_RANGES.has(rawRange) ? rawRange : "month";
    const format = req.nextUrl.searchParams.get("format") ?? "json";

    await ensureTokenUsageCollected();
    const report = await computeRoiReport({
      range,
      privacyMode: settings.privacyMode,
    });

    if (format === "csv") {
      return new NextResponse(exportRoiCsv(report), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="tokenscope-roi-${range}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return json(report);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}
