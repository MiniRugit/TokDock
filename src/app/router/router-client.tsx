"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, Copy, Route, Shield } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { usePrivacy } from "@/components/privacy-provider";
import { ProviderLogo } from "@/components/provider-logo";
import { SnapshotAge, useProviderCacheUpdates } from "@/components/provider-cache-updates";
import { Badge } from "@/components/reui/badge";
import { Frame, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { FreeTaskCategory } from "@/lib/free-finder/catalog";
import type { RouterRecommendation, RoutingStrategy } from "@/lib/router/engine";

const ACTIVITIES: Array<{ value: FreeTaskCategory; label: string }> = [
  { value: "coding", label: "Coding" },
  { value: "reasoning", label: "Reasoning" },
  { value: "fast_chat", label: "Fast Chat" },
  { value: "long_context", label: "Long Context" },
  { value: "vision", label: "Vision" },
];

const PRIORITIES: Array<{ value: RoutingStrategy; label: string }> = [
  { value: "balanced", label: "Balanced" },
  { value: "free_first", label: "Free First" },
  { value: "subscription_first", label: "Subscriptions" },
  { value: "best_quality", label: "Best Available" },
  { value: "privacy_first", label: "Local Only" },
];

export function RouterClient() {
  const { privacyMode } = usePrivacy();
  const [task, setTask] = useState<FreeTaskCategory>("coding");
  const [strategy, setStrategy] = useState<RoutingStrategy>("balanced");
  const [zeroCost, setZeroCost] = useState(false);
  const [rec, setRec] = useState<
    (RouterRecommendation & { snapshotUpdatedAt: number | null }) | null
  >(null);
  const [revision, setRevision] = useState<number | null>();
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);
  useProviderCacheUpdates(setRevision);

  useEffect(() => {
    if (revision === undefined) return;
    const controller = new AbortController();
    const qs = new URLSearchParams({
      task,
      strategy,
      zeroCost: String(zeroCost),
    });
    fetch(`/api/router?${qs.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load recommendation");
        return (await response.json()) as NonNullable<typeof rec>;
      })
      .then((recommendation) => {
        if (controller.signal.aborted) return;
        setRec(recommendation);
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [task, strategy, zeroCost, revision]);

  const handleCopy = () => {
    if (!rec) return;
    void navigator.clipboard?.writeText(rec.primary.target);
    setCopied(true);
    toast.success(`Copied ${rec.primary.target}`);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
              <Route className="size-5" /> Smart Router
            </h1>
            <span className="text-xs text-muted-foreground">
              <SnapshotAge updatedAt={rec?.snapshotUpdatedAt ?? null} />
            </span>
          </div>
          <label className="flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1.5 text-xs font-medium">
            <input
              type="checkbox"
              checked={zeroCost}
              onChange={(e) => setZeroCost(e.target.checked)}
            />
            €0 only
          </label>
        </div>

        {/* Compact Single Control Bar */}
        <Frame>
          <FramePanel className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="flex flex-wrap gap-1.5">
              {ACTIVITIES.map((a) => (
                <button
                  key={a.value}
                  type="button"
                  onClick={() => setTask(a.value)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                    task === a.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-card text-foreground hover:bg-muted"
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PRIORITIES.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setStrategy(p.value)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                    strategy === p.value
                      ? "border-secondary-foreground/20 bg-secondary text-secondary-foreground"
                      : "bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </FramePanel>
        </Frame>

        {error ? (
          <p role="alert" className="text-xs text-destructive">
            Could not update recommendation.
          </p>
        ) : null}

        {!rec && !error ? (
          <Skeleton className="h-28 w-full" aria-label="Loading recommendation" />
        ) : null}

        {rec ? (
          <>
            {/* Recommended */}
            <Frame>
              <FrameHeader className="flex flex-row items-center justify-between py-2.5">
                <FrameTitle className="flex items-center gap-2 text-sm">
                  <span>Recommended</span>
                  {rec.strictZeroCostApplied ? (
                    <Badge variant="success-light" size="xs" className="gap-1">
                      <Shield className="size-3" /> €0 Guard
                    </Badge>
                  ) : null}
                </FrameTitle>
                <div className="flex items-center gap-2">
                  <Button size="xs" variant="outline" onClick={handleCopy}>
                    {copied ? (
                      <Check className="mr-1 size-3 text-emerald-500" />
                    ) : (
                      <Copy className="mr-1 size-3" />
                    )}
                    Copy Model ID
                  </Button>
                </div>
              </FrameHeader>
              <FramePanel className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  {rec.primary.providerId ? (
                    <ProviderLogo provider={rec.primary.providerId} size="md" />
                  ) : null}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-semibold">
                        {rec.primary.target}
                      </span>
                      <Badge variant="success-light" size="xs">
                        {rec.primary.availability === "available"
                          ? "Available"
                          : rec.primary.availability}
                      </Badge>
                      <Badge variant="outline" size="xs">
                        {rec.primary.channel}
                      </Badge>
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {rec.primary.provider}
                      </span>
                      {" · "}
                      {rec.primary.rationale}
                    </div>
                  </div>
                </div>
                <div className="text-right text-xs tabular-nums">
                  <div className="font-semibold">
                    {privacyMode
                      ? "$•••"
                      : rec.primary.estimatedInputPerMillionUsd === 0 &&
                          rec.primary.estimatedOutputPerMillionUsd === 0
                        ? "$0.00 extra cost"
                        : `$${rec.primary.estimatedInputPerMillionUsd} / $${rec.primary.estimatedOutputPerMillionUsd} per 1M`}
                  </div>
                  {rec.primary.remainingPercent !== undefined ? (
                    <div className="text-emerald-600 dark:text-emerald-400">
                      {rec.primary.remainingPercent}% left
                    </div>
                  ) : null}
                </div>
              </FramePanel>
            </Frame>

            {/* Alternatives */}
            <Frame>
              <FrameHeader className="py-2.5">
                <FrameTitle className="text-sm">
                  Alternatives ({rec.candidates.length})
                </FrameTitle>
              </FrameHeader>
              <FramePanel className="divide-y p-0">
                {rec.candidates.map((c) => (
                  <div
                    key={`avail-${c.rank}-${c.target}-${c.provider}`}
                    className="flex items-center justify-between gap-3 px-4 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {c.providerId ? (
                        <ProviderLogo provider={c.providerId} size="sm" />
                      ) : null}
                      <div className="min-w-0">
                        <div className="truncate font-mono font-medium">
                          #{c.rank} {c.target}
                        </div>
                        <div className="truncate text-muted-foreground">
                          {c.provider} · {c.rationale}
                        </div>
                      </div>
                    </div>
                    <Badge variant="outline" size="xs" className="shrink-0">
                      {c.channel}
                    </Badge>
                  </div>
                ))}
              </FramePanel>
            </Frame>

            {rec.unconfiguredOrDepleted.length > 0 ? (
              <details className="rounded-lg border bg-card px-4 py-2.5 text-xs">
                <summary className="cursor-pointer font-medium text-muted-foreground">
                  Show unavailable ({rec.unconfiguredOrDepleted.length})
                </summary>
                <div className="mt-2.5 space-y-1.5">
                  {rec.unconfiguredOrDepleted.map((c) => (
                    <div
                      key={`unavail-${c.rank}-${c.target}-${c.provider}`}
                      className="flex items-center justify-between gap-3 rounded border bg-muted/20 px-3 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {c.providerId ? (
                          <ProviderLogo provider={c.providerId} size="sm" />
                        ) : null}
                        <div className="min-w-0">
                          <div className="truncate font-mono font-medium">
                            {c.target}
                          </div>
                          <div className="truncate text-muted-foreground">
                            {c.provider} · {c.rationale}
                          </div>
                        </div>
                      </div>
                      <Link
                        href="/keys"
                        className="shrink-0 rounded border px-2 py-0.5 font-medium hover:bg-muted"
                      >
                        Connect
                      </Link>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
