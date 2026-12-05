import { NextResponse } from "next/server";
import { isValidKeyId, requirePasskeyIfEnabled } from "@/app/api/keys/utils";
import {
  deleteOAuthAccount,
  listOAuthAccounts,
  renameOAuthAccount,
} from "@/lib/auth/oauth-accounts";

export async function GET() {
  try {
    const accounts = await listOAuthAccounts("antigravity");
    return NextResponse.json({ accounts });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to list Antigravity accounts.",
      },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const passkeyCheck = await requirePasskeyIfEnabled(request);
  if (passkeyCheck) return passkeyCheck;
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id")?.trim() ?? "";
    if (!isValidKeyId(id)) {
      return NextResponse.json(
        { error: "Valid account UUID id is required." },
        { status: 400 },
      );
    }

    const deleted = await deleteOAuthAccount(id);
    if (!deleted) {
      return NextResponse.json(
        { error: "Antigravity account not found." },
        { status: 404 },
      );
    }

    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to remove Antigravity account.",
      },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const passkeyCheck = await requirePasskeyIfEnabled(request);
  if (passkeyCheck) return passkeyCheck;
  try {
    const body = (await request.json()) as { id?: unknown; label?: unknown };
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const label = typeof body.label === "string" ? body.label.trim() : "";

    if (!isValidKeyId(id)) {
      return NextResponse.json(
        { error: "Valid account UUID id is required." },
        { status: 400 },
      );
    }
    if (!label || label.length > 80) {
      return NextResponse.json(
        { error: "Label must be between 1 and 80 characters." },
        { status: 422 },
      );
    }

    const updated = await renameOAuthAccount(id, label);
    if (!updated) {
      return NextResponse.json(
        { error: "Antigravity account not found." },
        { status: 404 },
      );
    }

    return NextResponse.json({ account: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to rename Antigravity account.",
      },
      { status: 500 },
    );
  }
}
