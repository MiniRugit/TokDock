import { NextRequest } from "next/server";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  requirePasskeyIfEnabled,
} from "@/app/api/keys/utils";
import {
  BUDGET_PRESET_USD,
  evaluateBudgetStatus,
  type BudgetPreset,
} from "@/lib/budget/guard";
import { updateSettings } from "@/lib/settings/store";

export async function GET() {
  try {
    const status = await evaluateBudgetStatus();
    return json(status);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const denied = await requirePasskeyIfEnabled(req);
    if (denied) return denied;
    const body = (await req.json()) as {
      preset?: BudgetPreset;
      monthlyCapUsd?: number;
      perProjectCaps?: Record<string, number>;
      strictZeroCostGuard?: boolean;
    };
    const preset = body.preset ?? "custom";
    const cap =
      preset !== "custom"
        ? BUDGET_PRESET_USD[preset]
        : Number(body.monthlyCapUsd ?? 0);
    const strictZero =
      preset === "strict_zero" ? true : Boolean(body.strictZeroCostGuard);

    await updateSettings({
      budgetMode: {
        preset,
        monthlyCapUsd: cap,
        perProjectCaps: body.perProjectCaps ?? {},
        strictZeroCostGuard: strictZero,
      },
    });
    const status = await evaluateBudgetStatus();
    return json(status);
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 400));
  }
}
