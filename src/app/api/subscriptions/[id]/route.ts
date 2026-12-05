import { NextRequest } from "next/server";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  requirePasskeyIfEnabled,
} from "@/app/api/keys/utils";
import {
  deleteSubscription,
  getSubscriptionById,
  recordPayment,
  upsertSubscription,
  type PaymentInput,
  type SubscriptionInput,
} from "@/lib/subscriptions/store";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requirePasskeyIfEnabled(req);
    if (denied) return denied;
    const { id } = await context.params;
    const existing = await getSubscriptionById(id);
    if (!existing) {
      return json({ error: "Subscription not found" }, { status: 404 });
    }
    const patch = (await req.json()) as Partial<SubscriptionInput>;
    const updated = await upsertSubscription({
      ...existing,
      ...patch,
      id: existing.id,
      provider: existing.provider,
      accountId: patch.accountId ?? existing.accountId,
    });
    return json({ subscription: updated });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 400));
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requirePasskeyIfEnabled(req);
    if (denied) return denied;
    const { id } = await context.params;
    const deleted = await deleteSubscription(id);
    if (!deleted) {
      return json({ error: "Subscription not found" }, { status: 404 });
    }
    return json({ ok: true });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requirePasskeyIfEnabled(req);
    if (denied) return denied;
    const { id } = await context.params;
    const body = (await req.json()) as Omit<PaymentInput, "subscriptionId">;
    const payment = await recordPayment({
      ...body,
      subscriptionId: id,
    });
    return json({ payment }, { status: 201 });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 400));
  }
}
