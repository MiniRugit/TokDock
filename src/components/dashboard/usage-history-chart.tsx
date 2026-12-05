"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { UsageHistoryPoint } from "@/lib/history/store";
import { PROVIDER_CATALOG } from "./provider-catalog";

type HistoryMode = "tokens" | "quota";
type HistoryRange = "today" | "7d" | "month" | "year" | "all";

interface TokenBucket {
  bucket: string;
  tokens: number;
  input: number;
  output: number;
  cached: number;
  events: number;
}

interface QuotaPoint extends UsageHistoryPoint {
  remainingPercent?: number;
}

const TOKEN_CHART_CONFIG = {
  tokens: {
    label: "Tokens",
    color: "var(--chart-1)",
  },
} satisfies ChartConfig;

const QUOTA_CHART_CONFIG = {
  remainingPercent: {
    label: "Quota remaining (%)",
    color: "var(--chart-2)",
  },
} satisfies ChartConfig;

const RANGE_LABELS: Record<HistoryRange, string> = {
  today: "Today",
  "7d": "Last 7 days",
  month: "Last 30 days",
  year: "Last 1 year",
  all: "All time",
};

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function UsageHistoryChart() {
  const [mode, setMode] = useState<HistoryMode>("tokens");
  const [provider, setProvider] = useState<string>("all");
  const [range, setRange] = useState<HistoryRange>("7d");
  const [tokenSeries, setTokenSeries] = useState<TokenBucket[]>([]);
  const [totalTokens, setTotalTokens] = useState(0);
  const [totalEvents, setTotalEvents] = useState(0);
  const [quotaPoints, setQuotaPoints] = useState<QuotaPoint[]>([]);
  const [observedRange, setObservedRange] = useState<{
    earliest: string;
    latest: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ mode, range });
      if (provider !== "all") {
        params.set("provider", provider);
      }
      const res = await fetch(`/api/history?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        mode?: HistoryMode;
        series?: TokenBucket[];
        totalTokens?: number;
        totalEvents?: number;
        points?: QuotaPoint[];
        observedRange?: { earliest: string; latest: string } | null;
      };
      setObservedRange(data.observedRange ?? null);
      if (mode === "tokens") {
        setTokenSeries(data.series ?? []);
        setTotalTokens(data.totalTokens ?? 0);
        setTotalEvents(data.totalEvents ?? 0);
      } else {
        setQuotaPoints(data.points ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [mode, provider, range]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory]);

  const quotaChartData = useMemo(() => {
    return quotaPoints
      .filter(
        (p) =>
          typeof p.remainingPercent === "number" ||
          typeof p.usedPercent === "number",
      )
      .map((p) => {
        const rem =
          p.remainingPercent ??
          Math.max(0, Math.round(100 - (p.usedPercent ?? 0)));
        return {
          time: new Date(p.timestamp).toLocaleString([], {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }),
          remainingPercent: rem,
          series: `${p.provider} · ${p.windowLabel}`,
        };
      });
  }, [quotaPoints]);

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {mode === "tokens" ? "Token Usage History" : "Quota Snapshots History"}
            <Badge variant="outline" size="sm">
              {mode === "tokens"
                ? `${formatCompactTokens(totalTokens)} tokens · ${totalEvents.toLocaleString()} events`
                : `${quotaPoints.length} snapshots`}
            </Badge>
          </CardTitle>
          <CardDescription>
            {mode === "tokens"
              ? "Aggregated from local token_usage_events in SQLite using local-timezone calendar boundaries."
              : "Remaining quota % snapshots recorded in SQLite usage_history."}
            {observedRange
              ? ` Observed span: ${observedRange.earliest.slice(0, 10)} → ${observedRange.latest.slice(0, 10)}.`
              : ""}
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border bg-muted/40 p-0.5">
            {(
              [
                ["tokens", "Token History"],
                ["quota", "Quota Snapshots"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  mode === m
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <Select
            value={provider}
            onValueChange={(value) => {
              if (value) setProvider(value);
            }}
          >
            <SelectTrigger className="w-44" aria-label="Filter history by provider">
              <SelectValue>
                {provider === "all"
                  ? "All providers"
                  : PROVIDER_CATALOG.find((p) => p.id === provider)?.name ??
                    provider}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All providers</SelectItem>
              {PROVIDER_CATALOG.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={range}
            onValueChange={(value) => {
              if (value) setRange(value as HistoryRange);
            }}
          >
            <SelectTrigger className="w-36" aria-label="History timeframe">
              <SelectValue>{RANGE_LABELS[range]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="month">Last 30 days</SelectItem>
              <SelectItem value="year">Last 1 year</SelectItem>
              <SelectItem value="all">All time</SelectItem>
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadHistory()}
            disabled={loading}
          >
            <RefreshCw
              className={loading ? "size-3.5 animate-spin" : "size-3.5"}
              aria-hidden="true"
            />
            Reload
          </Button>
        </div>
      </CardHeader>

      <CardContent>
        {mode === "tokens" ? (
          tokenSeries.length === 0 ? (
            <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
              No token usage events recorded for this provider and timeframe.
            </div>
          ) : (
            <ChartContainer config={TOKEN_CHART_CONFIG} className="h-[300px] w-full">
              <BarChart data={tokenSeries} margin={{ left: 8, right: 8, top: 8 }}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="bucket"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={20}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={56}
                  tickFormatter={(value) => formatCompactTokens(Number(value))}
                />
                <ChartTooltip
                  content={<ChartTooltipContent indicator="dot" />}
                />
                <Bar
                  dataKey="tokens"
                  fill="var(--color-tokens)"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ChartContainer>
          )
        ) : quotaChartData.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            No percentage-based quota history recorded for this filter yet.
            Refresh your providers to start collecting local snapshots.
          </div>
        ) : (
          <ChartContainer config={QUOTA_CHART_CONFIG} className="h-[300px] w-full">
            <AreaChart data={quotaChartData} margin={{ left: 8, right: 8, top: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="time"
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                domain={[0, 100]}
                tickLine={false}
                axisLine={false}
                width={38}
                tickFormatter={(value) => `${value}%`}
              />
              <ChartTooltip
                content={<ChartTooltipContent indicator="dot" />}
              />
              <Area
                type="monotone"
                dataKey="remainingPercent"
                stroke="var(--color-remainingPercent)"
                fill="var(--color-remainingPercent)"
                fillOpacity={0.2}
                strokeWidth={2}
              />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
