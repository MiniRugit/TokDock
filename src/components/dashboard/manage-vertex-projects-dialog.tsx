"use client";

import { useEffect, useMemo, useState } from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { fetchWithPasskeyRetry } from "@/lib/auth/passkey-client";

interface VertexAccountGroup {
  account: string;
  active: boolean;
  tokenValid: boolean;
  projects: Array<{ id: string; name?: string }>;
}

export function ManageVertexProjectsDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (hiddenProjects: string[]) => void;
}) {
  const [accounts, setAccounts] = useState<VertexAccountGroup[]>([]);
  const [hiddenProjects, setHiddenProjects] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setLoading(true);
      fetch("/api/auth/vertexai", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then(
          (
            data: {
              accounts?: VertexAccountGroup[];
              hiddenVertexProjects?: string[];
            } | null,
          ) => {
            if (cancelled || !data) return;
            setAccounts(data.accounts ?? []);
            setHiddenProjects(data.hiddenVertexProjects ?? []);
          },
        )
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open]);

  const hiddenSet = useMemo(() => new Set(hiddenProjects), [hiddenProjects]);

  const totals = useMemo(() => {
    const allIds = new Set<string>();
    for (const acc of accounts) {
      for (const p of acc.projects) {
        allIds.add(p.id);
      }
    }
    let visible = 0;
    for (const id of allIds) {
      if (!hiddenSet.has(id)) visible += 1;
    }
    return {
      accounts: accounts.length,
      totalProjects: allIds.size,
      visibleProjects: visible,
      hiddenCount: allIds.size - visible,
    };
  }, [accounts, hiddenSet]);

  const toggleProject = (projectId: string, monitor: boolean) => {
    setHiddenProjects((prev) => {
      const next = new Set(prev);
      if (monitor) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      return Array.from(next);
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetchWithPasskeyRetry("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hiddenVertexProjects: hiddenProjects }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "Failed to save project preferences");
      }
      toast.success(
        `Vertex AI projects updated (${totals.visibleProjects}/${totals.totalProjects} monitored)`,
      );
      onOpenChange(false);
      onSaved(hiddenProjects);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to save preferences",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SlidersHorizontal className="size-4" aria-hidden="true" />
            <span>Manage Vertex AI Projects</span>
          </DialogTitle>
          <DialogDescription>
            Select which Google Cloud projects to monitor. Hidden projects are excluded from polling and removed only from TokenScope&apos;s view.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <Badge variant="info-light" size="xs">
                {totals.accounts} {totals.accounts === 1 ? "account" : "accounts"}
              </Badge>
              <span className="text-muted-foreground tabular-nums">
                {totals.visibleProjects} / {totals.totalProjects} projects monitored
              </span>
            </div>
            <div className="flex items-center gap-3">
              {totals.hiddenCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setHiddenProjects([])}
                >
                  <RotateCcw className="mr-1 size-3" />
                  Restore all ({totals.hiddenCount})
                </Button>
              )}
              <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                <span>Show hidden projects</span>
                <Switch
                  checked={showHidden}
                  onCheckedChange={(checked) => setShowHidden(Boolean(checked))}
                />
              </label>
            </div>
          </div>

          <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
            {loading ? (
              <div className="py-6 text-center text-xs text-muted-foreground">
                Loading Google Cloud accounts and projects…
              </div>
            ) : accounts.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">
                No authenticated Google Cloud accounts found.
              </div>
            ) : (
              accounts.map((acc) => {
                const visibleRows = acc.projects.filter(
                  (p) => showHidden || !hiddenSet.has(p.id),
                );
                return (
                  <div key={acc.account} className="rounded-lg border p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-medium text-foreground">
                        {acc.account}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={acc.tokenValid ? "success-light" : "warning-light"}
                          size="xs"
                        >
                          {acc.tokenValid ? "Token OK" : "Re-auth"}
                        </Badge>
                        <Badge variant="outline" size="xs">
                          {acc.projects.length} {acc.projects.length === 1 ? "project" : "projects"}
                        </Badge>
                      </div>
                    </div>

                    {visibleRows.length === 0 ? (
                      <div className="text-[11px] text-muted-foreground">
                        {acc.projects.length === 0
                          ? "No active projects on this account."
                          : "All projects on this account are hidden (toggle Show hidden projects to restore)."}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {visibleRows.map((proj) => {
                          const monitored = !hiddenSet.has(proj.id);
                          return (
                            <label
                              key={`${acc.account}:${proj.id}`}
                              className={`flex cursor-pointer items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs transition-colors hover:bg-muted/40 ${
                                monitored ? "bg-background" : "bg-muted/20 opacity-65"
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Checkbox
                                  checked={monitored}
                                  onCheckedChange={(checked) =>
                                    toggleProject(proj.id, Boolean(checked))
                                  }
                                />
                                <div className="min-w-0">
                                  <div className="truncate font-medium text-foreground">
                                    {proj.name ?? proj.id}
                                  </div>
                                  {proj.name && proj.name !== proj.id ? (
                                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                                      {proj.id}
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                              {!monitored && (
                                <Badge variant="outline" size="xs">
                                  Hidden
                                </Badge>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleSave()}
          >
            {saving ? "Saving…" : "Save preferences"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
