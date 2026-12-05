import { getKeyUsage } from "@/lib/keys/service";
import { errorMessage, errorResponse, isValidKeyId, json } from "../../utils";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!isValidKeyId(id)) return errorResponse("Invalid key id", 400);
  try {
    return json({ usage: await getKeyUsage(id) });
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}
