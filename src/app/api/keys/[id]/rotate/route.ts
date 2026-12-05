import { rotateKeySchema } from "@/lib/keys/schemas";
import { rotateKey } from "@/lib/keys/service";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  isValidKeyId,
  json,
  readJsonBody,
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
  let body: unknown;

  try {
    body = await readJsonBody(request);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error));
  }

  const parsed = rotateKeySchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse("Invalid rotation request", 422);
  }

  try {
    return json({
      result: await rotateKey(
        id,
        parsed.data?.managementKeyId,
        parsed.data?.newSecret,
      ),
    });
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}
