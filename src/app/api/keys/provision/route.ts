import { provisionKeySchema } from "@/lib/keys/schemas";
import { provisionKey } from "@/lib/keys/service";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  readJsonBody,
} from "../utils";

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await readJsonBody(request);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error));
  }

  const parsed = provisionKeySchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse("Invalid provisioning request", 422);
  }

  try {
    const result = await provisionKey(parsed.data);
    return json(result, { status: 201 });
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}
