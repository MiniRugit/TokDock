import { deletePasskey } from "@/lib/security/passkey";
import {
  errorMessage,
  errorResponse,
  json,
  requirePasskeyIfEnabled,
} from "@/app/api/keys/utils";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(request: Request, context: RouteContext) {
  const passkeyCheck = await requirePasskeyIfEnabled(request);
  if (passkeyCheck) {
    return passkeyCheck;
  }

  const { id } = await context.params;
  if (!id || id.length > 512) {
    return errorResponse("Invalid passkey id", 400);
  }

  try {
    const removed = await deletePasskey(id);
    if (!removed) {
      return errorResponse("Passkey not found", 404);
    }
    return json({ removed: true });
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}
