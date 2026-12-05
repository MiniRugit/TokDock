import { beginPasskeyAuthentication } from "@/lib/security/passkey";
import { errorMessage, errorResponse, json } from "@/app/api/keys/utils";

export async function POST(request: Request) {
  try {
    return json(await beginPasskeyAuthentication(request));
  } catch (error) {
    return errorResponse(errorMessage(error), 400);
  }
}
