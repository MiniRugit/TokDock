import { NextResponse } from "next/server";
import { requirePasskeyIfEnabled } from "@/app/api/keys/utils";
import { importSettingsSafe } from "@/lib/settings/store";

export async function POST(request: Request) {
  const passkeyCheck = await requirePasskeyIfEnabled(request);
  if (passkeyCheck) return passkeyCheck;
  try {
    const payload = (await request.json()) as unknown;
    const settings = await importSettingsSafe(payload);
    return NextResponse.json({ settings });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Invalid settings payload.",
      },
      { status: 400 },
    );
  }
}
