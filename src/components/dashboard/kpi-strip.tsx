"use client";

import { Activity, Clock, KeyRound, TrendingUp } from "lucide-react";
import { Badge } from "@/components/reui/badge";
import { Card, CardContent } from "@/components/ui/card";

export interface NextResetInfo {
  countdown: string;
  label: string;
}

interface KpiStripProps {
  connectedSubscriptions: number;
  activeApiAccounts: number;
  activeApiProviders: number;
  estimatedApiValueUsd: number | null;
  nextReset: NextResetInfo | null;
  privacyMode: boolean;
}

export function KpiStrip({
  connectedSubscriptions,
  activeApiAccounts,
  activeApiProviders,
  estimatedApiValueUsd,
  nextReset,
  privacyMode,
}: KpiStripProps) {
  const cards = [
    {
      title: "Subscriptions",
      value: String(connectedSubscriptions),
      badge: connectedSubscriptions > 0 ? "Active" : "None",
      badgeVariant:
        connectedSubscriptions > 0
          ? ("success-light" as const)
          : ("outline" as const),
      icon: Activity,
    },
    {
      title: "API Accounts",
      value: String(activeApiAccounts),
      badge: `${activeApiProviders} ${activeApiProviders === 1 ? "provider" : "providers"}`,
      badgeVariant:
        activeApiAccounts > 0
          ? ("info-light" as const)
          : ("outline" as const),
      icon: KeyRound,
    },
    {
      title: "API Value (30d)",
      value: privacyMode
        ? "$•••"
        : estimatedApiValueUsd !== null
          ? `$${Math.round(estimatedApiValueUsd).toLocaleString()}`
          : "—",
      badge: "30d est.",
      badgeVariant: "outline" as const,
      icon: TrendingUp,
    },
    {
      title: "Next Reset",
      value: nextReset ? nextReset.countdown : "—",
      badge: nextReset ? nextReset.label : "No timer",
      badgeVariant: "outline" as const,
      icon: Clock,
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {cards.map((stat) => {
        const Icon = stat.icon;
        return (
          <Card key={stat.title} className="py-0">
            <CardContent className="flex flex-col gap-1.5 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate font-medium">{stat.title}</span>
                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-foreground text-xl font-semibold tracking-tight tabular-nums">
                  {stat.value}
                </span>
                <Badge variant={stat.badgeVariant} size="xs" className="max-w-full truncate">
                  {stat.badge}
                </Badge>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
