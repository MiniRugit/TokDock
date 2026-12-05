import { NextRequest } from "next/server";
import {
  errorMessage,
  errorResponse,
  errorStatus,
  json,
  requirePasskeyIfEnabled,
} from "@/app/api/keys/utils";
import { maskEmail } from "@/lib/settings/privacy";
import { getSettings } from "@/lib/settings/store";
import { detectSubscriptionDrafts } from "@/lib/subscriptions/drafts";
import {
  listPayments,
  listSubscriptions,
  upsertSubscription,
  type SubscriptionInput,
} from "@/lib/subscriptions/store";

function maskStr(value: string): string {
  return value.includes("@") ? maskEmail(value) : `${value.slice(0, 2)}***`;
}

export async function GET() {
  try {
    const [settings, initialSubs, payments] = await Promise.all([
      getSettings(),
      listSubscriptions(),
      listPayments(),
    ]);
    let subscriptions = initialSubs;
    const rawDrafts = await detectSubscriptionDrafts(subscriptions);

    // Auto-confirm detected zero-cost / Free plans so they don't require manual confirmation.
    const freeDrafts = rawDrafts.filter((d) => d.isFree);
    if (freeDrafts.length > 0) {
      for (const freeDraft of freeDrafts) {
        await upsertSubscription({
          provider: freeDraft.provider,
          accountId: freeDraft.accountId,
          accountLabel: freeDraft.accountLabel,
          planName: freeDraft.detectedPlan,
          billingCycle: freeDraft.suggestedCycle ?? "monthly",
          pricePaid: 0,
          currency: freeDraft.suggestedCurrency ?? "USD",
          activatedAt: freeDraft.detectedActivatedAt,
          renewsAt: freeDraft.detectedRenewsAt,
          autoRenew: false,
          isTrial: false,
        }).catch(() => undefined);
      }
      subscriptions = await listSubscriptions();
    }

    const remainingDrafts = rawDrafts.filter((d) => !d.isFree);
    const maskedSubs = settings.privacyMode
      ? subscriptions.map((s) => ({
          ...s,
          accountId: maskStr(s.accountId),
          accountLabel: maskStr(s.accountLabel),
        }))
      : subscriptions;
    const drafts = settings.privacyMode
      ? remainingDrafts.map((d) => ({
          ...d,
          accountId: maskStr(d.accountId),
          accountLabel: maskStr(d.accountLabel),
        }))
      : remainingDrafts;
    return json({
      subscriptions: maskedSubs,
      drafts,
      payments,
      privacyMode: settings.privacyMode,
    });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 500));
  }
}

export async function POST(req: NextRequest) {
  try {
    const denied = await requirePasskeyIfEnabled(req);
    if (denied) return denied;
    const body = (await req.json()) as SubscriptionInput;
    const saved = await upsertSubscription(body);
    return json({ subscription: saved }, { status: 201 });
  } catch (error) {
    return errorResponse(errorMessage(error), errorStatus(error, 400));
  }
}
