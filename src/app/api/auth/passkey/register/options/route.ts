import { z } from "zod";
import { beginPasskeyRegistration } from "@/lib/security/passkey";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  readJsonBody,
} from "@/app/api/keys/utils";

const schema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
  })
  .optional();

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error));
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return errorResponse("Invalid passkey registration request", 422);
  }

  try {
    return json(await beginPasskeyRegistration(request, parsed.data?.label));
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}
