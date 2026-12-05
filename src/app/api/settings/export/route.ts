import { NextResponse } from "next/server";
import { exportSettingsSafe } from "@/lib/settings/store";

export async function GET() {
  try {
    const exported = await exportSettingsSafe();
    return new NextResponse(`${JSON.stringify(exported, null, 2)}\n`, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="tokenscope-settings.json"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to export settings.",
      },
      { status: 500 },
    );
  }
}
