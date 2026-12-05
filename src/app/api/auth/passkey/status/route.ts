import { getMasterKeySource } from "@/lib/keys/crypto";
import { hasRegisteredPasskeys, listPasskeys } from "@/lib/security/passkey";
import { hasValidPasskeySession, hostnameFromHost } from "@/lib/security/request";
import { json } from "@/app/api/keys/utils";

export async function GET(request: Request) {
  const hostHeader = request.headers.get("host") ?? "";
  const hostname = hostnameFromHost(hostHeader);
  const credentials = await listPasskeys();
  const enabled = await hasRegisteredPasskeys();
  const verified = hasValidPasskeySession(request.headers.get("cookie"));

  return json({
    enabled,
    count: credentials.length,
    verified: enabled ? verified : true,
    hostSupported: hostname === "localhost",
    masterKeyBackend: getMasterKeySource(),
    credentials,
  });
}
