import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { completePasskeyAuthentication } from "@/lib/security/passkey";
import {
  createPasskeySessionToken,
  passkeyCookie,
  requestProtocolIsHttps,
} from "@/lib/security/request";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  readJsonBody,
} from "@/app/api/keys/utils";

const schema = z.object({
  challengeId: z.string().uuid(),
  response: z.record(z.string(), z.unknown()),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error));
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return errorResponse("Invalid passkey authentication payload", 422);
  }

  try {
    const credential = await completePasskeyAuthentication(
      request,
      parsed.data.challengeId,
      parsed.data.response as unknown as AuthenticationResponseJSON,
    );
    const token = createPasskeySessionToken();
    const res = json({ verified: true, credential });
    res.headers.append(
      "set-cookie",
      passkeyCookie(token, requestProtocolIsHttps(request.headers)),
    );
    return res;
  } catch (error) {
    return errorResponse(errorMessage(error), 401);
  }
}
