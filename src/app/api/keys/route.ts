import { createKeySchema } from "@/lib/keys/schemas";
import { createKey, listKeySummaries } from "@/lib/keys/service";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  readJsonBody,
} from "./utils";

export async function GET() {
  try {
    return json({ keys: await listKeySummaries() });
  } catch (error) {
    return errorResponse(errorMessage(error), 500);
  }
}

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await readJsonBody(request);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error));
  }

  const parsed = createKeySchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse("Invalid key payload", 422);
  }

  try {
    const key = await createKey(parsed.data);
    return json({ key }, { status: 201 });
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}
