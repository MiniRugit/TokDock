import { updateKeySchema } from "@/lib/keys/schemas";
import {
  getKeySummary,
  removeKey,
  updateKeyLabel,
} from "@/lib/keys/service";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  isValidKeyId,
  json,
  readJsonBody,
  requirePasskeyIfEnabled,
} from "../utils";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!isValidKeyId(id)) return errorResponse("Invalid key id", 400);
  try {
    return json({ key: await getKeySummary(id) });
  } catch (error) {
    return errorResponse(errorMessage(error), 404);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!isValidKeyId(id)) return errorResponse("Invalid key id", 400);
  let body: unknown;

  try {
    body = await readJsonBody(request);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error));
  }

  const parsed = updateKeySchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse("Invalid key update", 422);
  }

  try {
    return json({ key: await updateKeyLabel(id, parsed.data.label) });
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!isValidKeyId(id)) return errorResponse("Invalid key id", 400);
  const passkeyCheck = await requirePasskeyIfEnabled(request);
  if (passkeyCheck) return passkeyCheck;
  try {
    const removed = await removeKey(id);
    if (!removed) return errorResponse("Key not found", 404);
    return json({ removed: true });
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}
