import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { promisify } from "node:util";
import type { ProviderId } from "@/lib/providers/types";
import { safeHttpsRequest } from "@/lib/security/outbound";
import { maskEmail } from "@/lib/settings/privacy";
import {
  getSettings,
  getWebhookSecret,
  type WebhookEventType,
} from "@/lib/settings/store";

const execFileAsync = promisify(execFile);

export interface NotificationEventPayload {
  event: WebhookEventType;
  timestamp: string;
  provider: ProviderId;
  accountLabel: string;
  windowId?: string;
  usedPercent?: number;
  resetsAt?: string;
  message: string;
}

export function signWebhookPayload(
  payloadJson: string,
  secret: string,
): string {
  return `sha256=${createHmac("sha256", secret).update(payloadJson).digest("hex")}`;
}

export class NotificationCooldownTracker {
  private readonly lastSent = new Map<string, number>();

  shouldSend(
    key: string,
    cooldownMinutes: number,
    nowMs = Date.now(),
  ): boolean {
    const last = this.lastSent.get(key);
    const cooldownMs = Math.max(1, cooldownMinutes) * 60_000;
    if (last !== undefined && nowMs - last < cooldownMs) {
      return false;
    }
    this.lastSent.set(key, nowMs);
    return true;
  }
}

async function sendMacOSNotification(
  title: string,
  body: string,
): Promise<void> {
  if (process.platform !== "darwin") return;
  const safeTitle = title.replace(/["\\]/g, " ").slice(0, 80);
  const safeBody = body.replace(/["\\]/g, " ").slice(0, 200);
  try {
    await execFileAsync(
      "osascript",
      ["-e", `display notification "${safeBody}" with title "${safeTitle}"`],
      { timeout: 3_000 },
    );
  } catch {
    // Non-fatal if Notification Center is unavailable
  }
}

export async function dispatchQuotaEvents(
  events: NotificationEventPayload[],
  tracker = new NotificationCooldownTracker(),
): Promise<{ sentNotifications: number; sentWebhooks: number }> {
  const settings = await getSettings();
  if (!settings.notifications.enabled || events.length === 0) {
    return { sentNotifications: 0, sentWebhooks: 0 };
  }

  let sentNotifications = 0;
  let sentWebhooks = 0;

  for (const rawEv of events) {
    const maskedLabel = rawEv.accountLabel.includes("@")
      ? maskEmail(rawEv.accountLabel)
      : rawEv.provider === "vertexai"
        ? "GCP Project (masked)"
        : rawEv.accountLabel;
    const ev = settings.privacyMode
      ? {
          ...rawEv,
          accountLabel: maskedLabel,
          message: rawEv.message.replace(rawEv.accountLabel, maskedLabel),
        }
      : rawEv;
    const key = `${ev.event}:${ev.provider}:${rawEv.accountLabel}:${ev.windowId ?? "all"}`;
    if (!tracker.shouldSend(key, settings.notifications.cooldownMinutes)) {
      continue;
    }

    if (settings.notifications.desktopMacOS) {
      await sendMacOSNotification(
        `TokenScope · ${ev.provider}`,
        ev.message,
      );
      sentNotifications += 1;
    }

    const body = JSON.stringify(ev);
    const matchingHooks = settings.webhooks.filter(
      (wh) => wh.enabled && wh.events.includes(ev.event),
    );

    for (const wh of matchingHooks) {
      try {
        const secret = wh.hasSecret
          ? await getWebhookSecret(wh.id)
          : undefined;
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          "X-TokenScope-Event": ev.event,
          "X-TokenScope-Timestamp": ev.timestamp,
        };
        if (secret) {
          headers["X-TokenScope-Signature"] = signWebhookPayload(body, secret);
        }
        await safeHttpsRequest(wh.url, {
          method: "POST",
          headers,
          body,
          timeoutMs: 5_000,
          maxBytes: 64 * 1024,
        });
        sentWebhooks += 1;
      } catch {
        // Ignore individual webhook delivery failures
      }
    }
  }

  return { sentNotifications, sentWebhooks };
}
