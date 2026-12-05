"use client";

import Link from "next/link";
import { AlertCircle, KeyRound, RefreshCw } from "lucide-react";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type {
  ProviderId,
  ProviderSnapshot,
  UsageWindow,
} from "@/lib/providers/types";
import type { ProviderCatalogEntry } from "./provider-catalog";

type OverallStatus = ProviderSnapshot["status"] | "partial";

function statusBadgeVariant(
  status: OverallStatus,
): "success-light" | "destructive-light" | "warning-light" | "outline" {
  if (status === "ok") return "success-light";
  if (status === "auth_expired" || status === "error") {
    return "destructive-light";
  }
  if (status === "rate_limited" || status === "partial") {
    return "warning-light";
  }
  return "outline";
}

function qualityBadgeVariant(
  quality: UsageWindow["quality"],
): "success-light" | "info-light" | "warning-light" | "outline" {
  if (quality === "measured") return "success-light";
  if (quality === "reported") return "info-light";
  if (quality === "estimated") return "warning-light";
  return "outline";
}

export function overallProviderStatus(
  snapshots: ProviderSnapshot[],
): OverallStatus {
  if (snapshots.length === 0) return "not_connected";
  const okCount = snapshots.filter((s) => s.status === "ok").length;
  if (okCount === snapshots.length) return "ok";
  if (okCount > 0) return "partial";
  return snapshots[0].status;
}

function statusHeadingSuffix(status: ProviderSnapshot["status"]): string {
  switch (status) {
    case "auth_expired":
      return "authentication expired";
    case "rate_limited":
      return "rate limited";
    case "unavailable":
    case "error":
      return "unavailable";
    default:
      return "not connected";
  }
}

export function formatCountdown(dateString: string, nowMs: number): string {
  if (nowMs <= 0) return "—";
  const target = Date.parse(dateString);
  if (Number.isNaN(target)) return "—";
  const diffMs = target - nowMs;
  if (diffMs <= 0) return "resetting now";
  const totalSec = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `in ${days}d ${hours}h`;
  if (hours > 0) return `in ${hours}h ${mins}m`;
  if (mins > 0) return `in ${mins}m`;
  return `in ${totalSec}s`;
}

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function formatResetWithDate(dateString: string, nowMs: number): string {
  const rel = formatCountdown(dateString, nowMs);
  if (rel === "—" || rel === "resetting now") return rel;
  const targetMs = Date.parse(dateString);
  const target = new Date(targetMs);
  const now = new Date(nowMs);

  const hour24 = target.getHours();
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const mins = String(target.getMinutes()).padStart(2, "0");
  const ampm = hour24 >= 12 ? "pm" : "am";
  const timeStr = `${hour12}:${mins}${ampm}`;

  const nowDayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetDayStart = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const dayDiff = Math.round((targetDayStart - nowDayStart) / 86_400_000);

  if (dayDiff === 0) return `${rel} (Today ${timeStr})`;
  if (dayDiff === 1) return `${rel} (Tomorrow ${timeStr})`;

  const weekday = WEEKDAYS_SHORT[target.getDay()];
  const dd = String(target.getDate()).padStart(2, "0");
  const mm = String(target.getMonth() + 1).padStart(2, "0");
  return `${rel} (${weekday} ${dd}/${mm} ${timeStr})`;
}

function formatWindow(window: UsageWindow): string {
  if (window.unit === "percent" && window.usedPercent !== undefined) {
    return `${window.usedPercent}% used`;
  }
  if (
    window.remaining !== undefined &&
    window.limit !== undefined &&
    window.unit
  ) {
    return `${window.remaining} / ${window.limit} ${window.unit}`;
  }
  if (window.remaining !== undefined && window.unit === "usd") {
    return `$${window.remaining.toFixed(4)} remaining`;
  }
  if (window.used !== undefined && window.unit === "usd") {
    return `$${window.used.toFixed(4)} spent`;
  }
  if (window.used !== undefined && window.unit) {
    return `${window.used} ${window.unit}`;
  }
  return window.note ?? "—";
}

function accountDetail(snapshot: ProviderSnapshot): string {
  return (
    [snapshot.account.email, snapshot.account.plan]
      .filter((value): value is string => Boolean(value))
      .join(" · ") || snapshot.account.id
  );
}

function SetupGuide({
  entry,
  message,
  status = "not_connected",
}: {
  entry: ProviderCatalogEntry;
  message: string;
  status?: ProviderSnapshot["status"];
}) {
  return (
    <div className="rounded-lg border border-dashed p-3 text-sm space-y-2">
      <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
        <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
        <span className="font-medium">
          {entry.name} {statusHeadingSuffix(status)}
        </span>
      </div>
      <p className="text-muted-foreground">{message}</p>
      <p className="text-xs text-muted-foreground">
        <strong>Setup:</strong> {entry.setupNote}
      </p>
      <div className="pt-1">
        <Button variant="outline" size="sm" render={<Link href="/keys" />}>
          <KeyRound className="size-3.5" aria-hidden="true" />
          Manage API Keys
        </Button>
      </div>
    </div>
  );
}

export function ProviderCard({
  entry,
  snapshots,
  nowMs,
  refreshing,
  onRefresh,
}: {
  entry: ProviderCatalogEntry;
  snapshots: ProviderSnapshot[];
  nowMs: number;
  refreshing: boolean;
  onRefresh: (id: ProviderId) => void;
}) {
  const status = overallProviderStatus(snapshots);

  return (
    <Card className="h-full">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span>{entry.name}</span>
            <Badge variant={statusBadgeVariant(status)} size="sm">
              {status}
            </Badge>
          </CardTitle>
          <CardDescription>{entry.note}</CardDescription>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Refresh ${entry.name}`}
          disabled={refreshing}
          onClick={() => onRefresh(entry.id)}
        >
          <RefreshCw
            className={refreshing ? "size-3.5 animate-spin" : "size-3.5"}
            aria-hidden="true"
          />
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {snapshots.length === 0 ? (
          <SetupGuide
            entry={entry}
            message="No snapshot available."
            status="not_connected"
          />
        ) : (
          snapshots.map((snapshot, index) => (
            <div
              key={`${snapshot.account.id}-${index}`}
              className={
                index > 0 ? "space-y-4 border-t pt-4" : "space-y-4"
              }
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">
                    {snapshot.account.label}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {accountDetail(snapshot)} · Updated{" "}
                    {new Date(snapshot.fetchedAt).toLocaleTimeString()}
                  </div>
                </div>
                <Badge variant={statusBadgeVariant(snapshot.status)} size="sm">
                  {snapshot.status}
                </Badge>
              </div>

              {snapshot.status !== "ok" ? (
                <SetupGuide
                  entry={entry}
                  message={snapshot.message ?? "Provider unavailable."}
                  status={snapshot.status}
                />
              ) : snapshot.windows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No quota windows returned.
                </p>
              ) : (
                snapshot.windows.map((window) => (
                  <div key={window.id} className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{window.label}</span>
                        {window.kind === "session_5h" ? (
                          <Badge variant="outline" size="xs">
                            5h
                          </Badge>
                        ) : window.kind === "weekly" ? (
                          <Badge variant="outline" size="xs">
                            weekly
                          </Badge>
                        ) : null}
                        {window.quality ? (
                          <Badge
                            variant={qualityBadgeVariant(window.quality)}
                            size="xs"
                          >
                            {window.quality}
                          </Badge>
                        ) : null}
                      </div>
                      <span className="text-muted-foreground tabular-nums">
                        {formatWindow(window)}
                      </span>
                    </div>

                    {window.usedPercent !== undefined ? (
                      <Progress value={window.usedPercent} />
                    ) : null}

                    {window.range ? (
                      <div className="text-xs text-muted-foreground">
                        Range: {window.range.min}–{window.range.max}
                      </div>
                    ) : null}

                    <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5">
                      {window.resetsAt ? (
                        <span>
                          Resets {new Date(window.resetsAt).toLocaleString()}{" "}
                          <span className="font-medium text-primary">
                            ({formatCountdown(window.resetsAt, nowMs)})
                          </span>
                        </span>
                      ) : null}
                      {window.note && window.resetsAt ? <span>·</span> : null}
                      {window.note ? <span>{window.note}</span> : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
