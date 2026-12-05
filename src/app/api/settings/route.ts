import { NextResponse } from "next/server";
import { requirePasskeyIfEnabled } from "@/app/api/keys/utils";
import {
  getSettings,
  setWebhookSecret,
  updateSettings,
} from "@/lib/settings/store";

export async function GET() {
  try {
    const settings = await getSettings();
    return NextResponse.json({ settings });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load settings.",
      },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const passkeyCheck = await requirePasskeyIfEnabled(request);
  if (passkeyCheck) return passkeyCheck;
  try {
    const body = (await request.json()) as Record<string, unknown> & {
      webhookSecret?: { id?: string; secret?: string };
    };

    if (
      body.webhookSecret &&
      typeof body.webhookSecret.id === "string" &&
      typeof body.webhookSecret.secret === "string" &&
      body.webhookSecret.secret.trim()
    ) {
      await setWebhookSecret(
        body.webhookSecret.id.trim(),
        body.webhookSecret.secret.trim(),
      );
    }

    const { webhookSecret: _ignored, ...patch } = body;
    void _ignored;
    const settings = await updateSettings(patch);
    return NextResponse.json({ settings });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Invalid settings update.",
      },
      { status: 400 },
    );
  }
}
