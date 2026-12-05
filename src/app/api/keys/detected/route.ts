import { NextRequest } from "next/server";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  requirePasskeyIfEnabled,
} from "@/app/api/keys/utils";
import {
  importDetectedEnvKeyToVault,
  listDetectedLocalCredentials,
} from "@/lib/keys/detected";
import { getSettings } from "@/lib/settings/store";

export async function GET() {
  try {
    const settings = await getSettings();
    const res = await listDetectedLocalCredentials({
      privacyMode: settings.privacyMode,
    });
    return json(res);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}

export async function POST(req: NextRequest) {
  try {
    const denied = await requirePasskeyIfEnabled(req);
    if (denied) return denied;
    const body = (await req.json()) as { envVarName?: string };
    if (!body.envVarName) {
      return errorResponse("envVarName is required", 400);
    }
    const key = await importDetectedEnvKeyToVault(body.envVarName);
    return json({ key }, { status: 201 });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 400));
  }
}
