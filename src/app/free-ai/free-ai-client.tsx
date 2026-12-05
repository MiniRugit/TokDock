"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  ExternalLink,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { ProviderLogo } from "@/components/provider-logo";
import { useProviderCacheUpdates } from "@/components/provider-cache-updates";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Frame, FramePanel } from "@/components/reui/frame";
import { Input } from "@/components/ui/input";
import {
  findFreeModels,
  FREE_AI_CATALOG,
  type FreeModelEntry,
  type FreeTaskCategory,
} from "@/lib/free-finder/catalog";
import type { ProviderId } from "@/lib/providers/types";

const TASKS: Array<{ value: "" | FreeTaskCategory; label: string }> = [
  { value: "", label: "All Tasks" },
  { value: "coding", label: "Coding" },
  { value: "reasoning", label: "Reasoning" },
  { value: "fast_chat", label: "Fast Chat" },
  { value: "long_context", label: "Long Context" },
  { value: "vision", label: "Vision" },
];

const TASK_LABELS: Record<FreeTaskCategory, string> = {
  coding: "Coding",
  reasoning: "Reasoning",
  fast_chat: "Fast Chat",
  long_context: "Long Context",
  vision: "Vision",
};

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 1_000_000)}M`;
  return `${Math.round(tokens / 1_000)}K`;
}

interface ProviderGroup {
  provider: string;
  providerId?: ProviderId;
  models: FreeModelEntry[];
  isConnected: boolean;
  localOnly: boolean;
  noCard: boolean;
  accessLabel: string;
}

export function FreeAiClient() {
  const [query, setQuery] = useState("");
  const [task, setTask] = useState<"" | FreeTaskCategory>("");
  const [providerFilter, setProviderFilter] = useState("");
  const [localOnly, setLocalOnly] = useState(false);
  const [commercialOnly, setCommercialOnly] = useState(false);
  const [noCardOnly, setNoCardOnly] = useState(false);
  const [revision, setRevision] = useState<number | null>();
  useProviderCacheUpdates(setRevision);
  const [connectedProviders, setConnectedProviders] = useState<string[]>([]);
  const [selectedSetup, setSelectedSetup] = useState<FreeModelEntry | null>(
    null,
  );
  const [expandedProviders, setExpandedProviders] = useState<
    Record<string, boolean>
  >({});
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  const providers = useMemo(
    () => Array.from(new Set(FREE_AI_CATALOG.map((m) => m.provider))),
    [],
  );

  const models = useMemo(
    () =>
      findFreeModels({
        query,
        task: task || undefined,
        provider: providerFilter || undefined,
        localOnly,
        commercialOnly,
        noCardOnly,
      }),
    [query, task, providerFilter, localOnly, commercialOnly, noCardOnly],
  );

  const groups = useMemo<ProviderGroup[]>(() => {
    const map = new Map<string, FreeModelEntry[]>();
    for (const m of models) {
      const list = map.get(m.provider) ?? [];
      list.push(m);
      map.set(m.provider, list);
    }

    const result: ProviderGroup[] = [];
    for (const [provider, list] of map.entries()) {
      const first = list[0];
      const providerId = list.find((m) => m.providerId)?.providerId;
      const isConnected =
        providerId !== undefined && connectedProviders.includes(providerId);
      const local = list.every((m) => m.localOnly);
      const noCard = list.some((m) => m.paymentRequirement === "none");
      const accessLabel =
        first.accessMode === "local_ollama"
          ? "Local"
          : first.accessMode === "github_token"
            ? "GitHub PAT"
            : "API Key";

      result.push({
        provider,
        providerId,
        models: list,
        isConnected,
        localOnly: local,
        noCard,
        accessLabel,
      });
    }

    result.sort((a, b) => {
      if (a.isConnected !== b.isConnected) return a.isConnected ? -1 : 1;
      if (b.models.length !== a.models.length) {
        return b.models.length - a.models.length;
      }
      return a.provider.localeCompare(b.provider);
    });

    return result;
  }, [models, connectedProviders]);

  const hasActiveFilter = Boolean(
    query.trim() || task || providerFilter || localOnly || commercialOnly || noCardOnly,
  );

  useEffect(() => {
    if (revision === undefined) return;
    const controller = new AbortController();
    fetch("/api/free-models", { cache: "no-store", signal: controller.signal })
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as { connectedProviders: string[] })
          : undefined,
      )
      .then((result) => {
        if (result && !controller.signal.aborted) {
          setConnectedProviders(result.connectedProviders);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [revision]);

  const copyModelSlug = (slug: string) => {
    void navigator.clipboard?.writeText(slug);
    setCopiedSlug(slug);
    toast.success(`Copied ${slug}`);
    window.setTimeout(() => setCopiedSlug(null), 1500);
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
              <Sparkles className="size-5" /> Free AI Finder
            </h1>
            <Badge variant="outline" size="xs">
              {groups.length} providers · {models.length} models
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Input
              placeholder="Search models or providers..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-8 w-48 text-xs"
            />
            <select
              value={task}
              onChange={(e) => setTask(e.target.value as "" | FreeTaskCategory)}
              className="h-8 rounded-md border bg-background px-2"
            >
              {TASKS.map((t) => (
                <option key={t.label} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <select
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              className="h-8 rounded-md border bg-background px-2"
            >
              <option value="">All Providers</option>
              {providers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={noCardOnly}
              onChange={(e) => setNoCardOnly(e.target.checked)}
            />
            No credit card
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={commercialOnly}
              onChange={(e) => setCommercialOnly(e.target.checked)}
            />
            Commercial OK
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={localOnly}
              onChange={(e) => setLocalOnly(e.target.checked)}
            />
            Local only
          </label>
        </div>

        <div className="space-y-3">
          {groups.length === 0 ? (
            <Frame>
              <FramePanel className="p-6 text-center text-xs text-muted-foreground">
                No free models match the selected filters.
              </FramePanel>
            </Frame>
          ) : (
            groups.map((grp) => {
              const isExpanded =
                expandedProviders[grp.provider] ?? hasActiveFilter;
              return (
                <Frame key={grp.provider}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedProviders((prev) => ({
                        ...prev,
                        [grp.provider]: !isExpanded,
                      }))
                    }
                    className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-muted/35"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isExpanded ? (
                        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      {grp.providerId ? (
                        <ProviderLogo provider={grp.providerId} size="sm" />
                      ) : (
                        <span className="inline-flex size-6 items-center justify-center rounded-md border bg-muted text-[11px] font-semibold">
                          {grp.provider.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <span className="text-sm font-semibold">
                        {grp.provider}
                      </span>
                      <Badge
                        variant={grp.isConnected ? "success-light" : "outline"}
                        size="xs"
                      >
                        {grp.isConnected ? "Connected" : "Not configured"}
                      </Badge>
                      <Badge variant="info-light" size="xs">
                        {grp.models.length}{" "}
                        {grp.models.length === 1 ? "free model" : "free models"}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" size="xs">
                        {grp.accessLabel}
                      </Badge>
                      {grp.localOnly ? (
                        <Badge variant="success-light" size="xs" className="gap-1">
                          <Cpu className="size-3" /> Local
                        </Badge>
                      ) : null}
                      {grp.noCard ? (
                        <Badge variant="success-light" size="xs">
                          No card
                        </Badge>
                      ) : null}
                    </div>
                  </button>

                  {isExpanded ? (
                    <FramePanel className="divide-y border-t p-0">
                      {grp.models.map((m) => (
                        <div
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-foreground">
                                {m.displayName}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyModelSlug(m.modelSlug)}
                                className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                                title="Copy model ID"
                              >
                                {m.modelSlug}
                                {copiedSlug === m.modelSlug ? (
                                  <Check className="size-3 text-emerald-500" />
                                ) : (
                                  <Copy className="size-3" />
                                )}
                              </button>
                              <Badge variant="outline" size="xs">
                                {formatContextWindow(m.capabilities.contextWindow)} ctx
                              </Badge>
                              {m.suitableTasks.slice(0, 3).map((t) => (
                                <Badge key={t} variant="secondary" size="xs">
                                  {TASK_LABELS[t]}
                                </Badge>
                              ))}
                            </div>
                            <div className="text-muted-foreground">
                              {m.rateLimits.notes}
                            </div>
                          </div>

                          <Button
                            size="xs"
                            variant={grp.isConnected ? "secondary" : "outline"}
                            onClick={() => setSelectedSetup(m)}
                          >
                            Setup
                          </Button>
                        </div>
                      ))}
                    </FramePanel>
                  ) : null}
                </Frame>
              );
            })
          )}
        </div>

        <Dialog
          open={Boolean(selectedSetup)}
          onOpenChange={(open) => !open && setSelectedSetup(null)}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{selectedSetup?.displayName}</DialogTitle>
              <DialogDescription>
                {selectedSetup?.provider} ·{" "}
                <span className="font-mono">{selectedSetup?.modelSlug}</span>
              </DialogDescription>
            </DialogHeader>
            {selectedSetup && (
              <div className="space-y-3 text-xs">
                <div>
                  <div className="font-semibold">How to connect</div>
                  <p className="mt-1 text-muted-foreground">
                    {selectedSetup.setupSteps}
                  </p>
                </div>
                <div>
                  <div className="font-semibold">Payment &amp; Limits</div>
                  <p className="mt-1 text-muted-foreground">
                    {selectedSetup.paymentNotes} ({selectedSetup.rateLimits.notes})
                  </p>
                </div>
                <div>
                  <div className="font-semibold">Commercial &amp; Privacy</div>
                  <p className="mt-1 text-muted-foreground">
                    {selectedSetup.commercialNotes}
                  </p>
                </div>
                <div className="flex justify-between pt-2">
                  <a
                    href={selectedSetup.docsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    Official Rate Limits <ExternalLink className="size-3" />
                  </a>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => setSelectedSetup(null)}
                  >
                    Close
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
