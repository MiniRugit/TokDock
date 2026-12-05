import { NextResponse } from "next/server";
import { fetchAllProviderStatuses } from "@/lib/status/provider-status";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const force = url.searchParams.get("refresh") === "1";
    const statuses = await fetchAllProviderStatuses(force);
    return NextResponse.json({
      statuses,
      degradedCount: statuses.filter((s) => s.degraded).length,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch provider statuses.",
      },
      { status: 500 },
    );
  }
}
