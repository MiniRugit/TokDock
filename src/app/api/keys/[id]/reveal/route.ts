import { revealKey } from "@/lib/keys/service";
import {
  errorMessage,
  errorResponse,
  isValidKeyId,
  json,
  requirePasskeyIfEnabled,
} from "../../utils";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!isValidKeyId(id)) return errorResponse("Invalid key id", 400);
  const passkeyCheck = await requirePasskeyIfEnabled(request);
  if (passkeyCheck) return passkeyCheck;
  try {
    const result = await revealKey(id);
    return json({ secret: result.secret, key: result.key });
  } catch (error) {
    return errorResponse(errorMessage(error), 404);
  }
}
