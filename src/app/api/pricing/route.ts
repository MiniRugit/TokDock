import { NextRequest } from "next/server";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  requirePasskeyIfEnabled,
} from "@/app/api/keys/utils";
import {
  getCatalogStatus,
  loadUserPricingOverrides,
  refreshPricingCatalog,
  saveUserPricingOverride,
} from "@/lib/pricing/catalog";

export async function GET() {
  try {
    const [status, overrides] = await Promise.all([
      getCatalogStatus(),
      loadUserPricingOverrides(),
    ]);
    return json({ status, overrides });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}

export async function POST(req: NextRequest) {
  try {
    const denied = await requirePasskeyIfEnabled(req);
    if (denied) return denied;
    const body = (await req.json()) as {
      action?: "refresh" | "override";
      modelKey?: string;
      inputPerMillionUsd?: number;
      cachedInputPerMillionUsd?: number;
      cacheWrite5mPerMillionUsd?: number;
      outputPerMillionUsd?: number;
      isFree?: boolean;
    };

    if (body.action === "refresh") {
      const status = await refreshPricingCatalog();
      return json({ status });
    }

    if (body.action === "override" && body.modelKey) {
      const saved = await saveUserPricingOverride({
        modelKey: body.modelKey.trim(),
        inputPerMillionUsd: Number(body.inputPerMillionUsd ?? 0),
        cachedInputPerMillionUsd:
          body.cachedInputPerMillionUsd !== undefined
            ? Number(body.cachedInputPerMillionUsd)
            : undefined,
        cacheWrite5mPerMillionUsd:
          body.cacheWrite5mPerMillionUsd !== undefined
            ? Number(body.cacheWrite5mPerMillionUsd)
            : undefined,
        outputPerMillionUsd: Number(body.outputPerMillionUsd ?? 0),
        isFree: Boolean(body.isFree),
      });
      return json({ override: saved }, { status: 201 });
    }

    return errorResponse("Invalid pricing action", 400);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 400));
  }
}
