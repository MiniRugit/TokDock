"use client";

import { Fragment, memo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useQuotaClock } from "@/components/provider-cache-updates";
import { ProviderLogo } from "@/components/provider-logo";
import { Badge } from "@/components/reui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/reui/frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  computeDailyBudget,
  computeWindowPace,
} from "@/lib/analytics/pacing";
import { fetchWithPasskeyRetry } from "@/lib/auth/passkey-client";
import { maskMoney } from "@/lib/settings/privacy";
import type {
  ProviderId,
  ProviderSnapshot,
  UsageWindow,
} from "@/lib/providers/types";
import { formatResetWithDate } from "./provider-card";
import type { ProviderCatalogEntry } from "./provider-catalog";

export interface HiddenQuotaGroupsConfig {
  byProvider: Record<string, string[]>;
  byAccount: Record<string, string[]>;
}

interface QuotaTableProps {
  title: string;
  description?: string;
  entries: ProviderCatalogEntry[];
  snapshots: Partial<Record<ProviderId, ProviderSnapshot[]>>;
  monthlyPriceByAccount?: Record<string, string>;
  privacyMode?: boolean;
  refreshingIds: Record<string, boolean>;
  onRefresh: (id: ProviderId) => void;
  onConnect: (id: ProviderId) => void;
  onAccountMutated?: (id: ProviderId) => void;
  onDisplayNameSaved?: (rowKey: string, label: string) => void;
  hiddenQuotaGroups?: HiddenQuotaGroupsConfig;
  onHiddenQuotaGroupsChange?: (next: HiddenQuotaGroupsConfig) => void;
  onManageVertexProjects?: () => void;
}

const UUID_SUFFIX_RE =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

type AccountManageTarget =
  | { kind: "oauth"; provider: "antigravity" | "grok-bot"; uuid: string }
  | { kind: "key"; uuid: string };

function resolveManageTarget(
  provider: ProviderId,
  accountId: string,
): AccountManageTarget | undefined {
  const match = UUID_SUFFIX_RE.exec(accountId);
  if (!match) return undefined;
  const uuid = match[1];
  if (provider === "antigravity" && accountId.startsWith("antigravity-oauth-")) {
    return { kind: "oauth", provider: "antigravity", uuid };
  }
  if (provider === "grok-bot" && accountId.startsWith("grok-bot-oauth-")) {
    return { kind: "oauth", provider: "grok-bot", uuid };
  }
  return { kind: "key", uuid };
}

function statusVariant(
  status: ProviderSnapshot["status"],
): "success-light" | "destructive-light" | "warning-light" | "outline" {
  if (status === "ok") return "success-light";
  if (status === "auth_expired" || status === "error") return "destructive-light";
  if (status === "rate_limited") return "warning-light";
  return "outline";
}

function remainingPercentOf(w: UsageWindow): number | undefined {
  if (w.remainingPercent !== undefined && Number.isFinite(w.remainingPercent)) {
    return Math.max(0, Math.min(100, Math.round(w.remainingPercent)));
  }
  if (w.usedPercent !== undefined && Number.isFinite(w.usedPercent)) {
    return Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
  }
  return undefined;
}

function quotaIndicatorClass(remainingPercent: number): string {
  if (remainingPercent >= 51) return "bg-emerald-500";
  if (remainingPercent >= 26) return "bg-yellow-500";
  if (remainingPercent >= 11) return "bg-orange-500";
  return "bg-rose-500";
}

function quotaTextClass(remainingPercent: number): string {
  if (remainingPercent >= 51) return "text-emerald-700 dark:text-emerald-400";
  if (remainingPercent >= 26) return "text-yellow-700 dark:text-yellow-400 font-medium";
  if (remainingPercent >= 11) return "text-orange-600 dark:text-orange-400 font-medium";
  return "text-rose-600 dark:text-rose-400 font-medium";
}

function shortWindowLabel(provider: ProviderId, w: UsageWindow): string {
  if (provider === "antigravity") {
    const isGemini = /gemini|argon/i.test(w.label);
    const isWeekly = w.kind === "weekly" || /week/i.test(w.label);
    const is5h = w.kind === "session_5h" || /5h|5-h|session/i.test(w.label);
    if (isGemini && is5h) return "Gemini — 5h";
    if (isGemini && isWeekly) return "Gemini — Weekly";
    if (!isGemini && is5h) return "Claude/GPT — 5h";
    if (!isGemini && isWeekly) return "Claude/GPT — Weekly";
  }
  if (w.kind === "session_5h") return "5h";
  if (w.kind === "weekly") return "Weekly";
  if (w.kind === "daily") return "Daily";
  if (w.kind === "monthly") return "Monthly";
  if (w.kind === "balance") return "Balance";
  if (w.label.length <= 20) return w.label;
  return w.label
    .replace(/\s*\(UTC\)/gi, "")
    .replace(/Free requests observed/i, "Free reqs today")
    .replace(/Free remaining/i, "Free left")
    .replace(/Primary window/i, "5h")
    .replace(/Secondary window/i, "Weekly");
}

function isWeeklyBlockingFiveHour(windows: UsageWindow[]): boolean {
  const weekly = windows.filter((w) => w.kind === "weekly");
  const fiveHour = windows.filter((w) => w.kind === "session_5h");
  if (weekly.length === 0 || fiveHour.length === 0) return false;
  const exhaustedWeekly = weekly.some(
    (w) =>
      (w.usedPercent !== undefined && w.usedPercent >= 100) ||
      w.remainingPercent === 0,
  );
  const availableFiveHour = fiveHour.some(
    (w) => w.usedPercent !== undefined && w.usedPercent < 100,
  );
  return exhaustedWeekly && availableFiveHour;
}

function remainingLabel(w: UsageWindow): string {
  if (w.unit === "usd" && w.note === "Hidden in Privacy Mode") return "Hidden";
  if (w.unit === "percent" && w.usedPercent !== undefined) {
    const left =
      w.remainingPercent !== undefined
        ? Math.round(w.remainingPercent)
        : Math.max(0, Math.round(100 - w.usedPercent));
    return `${left}% left`;
  }
  if (w.remaining !== undefined && w.unit === "usd") {
    return `$${w.remaining.toFixed(2)} left`;
  }
  if (w.used !== undefined && w.unit === "usd") {
    return `$${w.used.toFixed(2)} used`;
  }
  if (w.remaining !== undefined && w.limit !== undefined && w.unit) {
    return `${w.remaining}/${w.limit}`;
  }
  if (w.used !== undefined && w.unit) {
    return `${w.used} ${w.unit}`;
  }
  if (w.note) {
    return w.note.length > 22 ? `${w.note.slice(0, 20)}…` : w.note;
  }
  return "—";
}

function shortAccountName(snap: ProviderSnapshot): string {
  const lbl = snap.account.label.trim();
  if (lbl.includes("@")) {
    return lbl.split("@")[0] || lbl;
  }
  return lbl;
}

function isUnusedVertexProject(snap: ProviderSnapshot): boolean {
  if (snap.status !== "ok") return true;
  const in30 = Number(snap.raw?.total_input_tokens_30d ?? 0);
  const out30 = Number(snap.raw?.total_output_tokens_30d ?? 0);
  const spend30 = Number(snap.raw?.estimated_spend_usd_30d ?? 0);
  const hasUsedWindow = snap.windows.some((w) => w.used !== undefined && w.used > 0);
  return in30 === 0 && out30 === 0 && spend30 === 0 && !hasUsedWindow;
}

function worstStatus(list: ProviderSnapshot[]): ProviderSnapshot["status"] {
  if (list.some((s) => s.status === "error")) return "error";
  if (list.some((s) => s.status === "auth_expired")) return "auth_expired";
  if (list.some((s) => s.status === "rate_limited")) return "rate_limited";
  if (list.some((s) => s.status === "ok")) return "ok";
  return list[0]?.status ?? "not_connected";
}

function isGroupHidden(
  providerId: string,
  rowKey: string,
  groupKey: string,
  cfg?: HiddenQuotaGroupsConfig,
): boolean {
  if (!cfg) return false;
  if (cfg.byProvider[providerId]?.includes(groupKey)) return true;
  if (cfg.byAccount[rowKey]?.includes(groupKey)) return true;
  return false;
}

function HideGroupMenu({
  providerName,
  groupLabel,
  onHideAccount,
  onHideProvider,
}: {
  providerName: string;
  groupLabel: string;
  onHideAccount: () => void;
  onHideProvider: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Hide ${groupLabel}`}
        title={`Hide ${groupLabel}`}
        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground opacity-40 transition hover:bg-muted hover:text-foreground hover:opacity-100"
      >
        <EyeOff className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onHideAccount}>
          Hide for this account
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onHideProvider}>
          Hide for all {providerName} accounts
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CompactQuotaRow({
  provider,
  w,
  blockedByWeekly = false,
  trailing,
}: {
  provider: ProviderId;
  w: UsageWindow;
  blockedByWeekly?: boolean;
  trailing?: React.ReactNode;
}) {
  const metricText = remainingLabel(w);
  const labelText = shortWindowLabel(provider, w);
  const remPct = remainingPercentOf(w);
  const barPct = blockedByWeekly ? 0 : remPct;
  const effectiveTextPct = blockedByWeekly ? 0 : remPct;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
      <span
        className="w-36 shrink-0 whitespace-nowrap text-muted-foreground"
        title={w.label}
      >
        {labelText}
      </span>
      {barPct !== undefined ? (
        <Progress
          value={barPct}
          className="h-1.5 w-24 shrink-0 sm:w-28"
          indicatorClassName={quotaIndicatorClass(barPct)}
        />
      ) : (
        <span className="w-24 shrink-0 text-[11px] text-muted-foreground sm:w-28">
          —
        </span>
      )}
      <span
        title={w.note ?? metricText}
        className={`w-20 shrink-0 truncate tabular-nums ${
          effectiveTextPct !== undefined
            ? quotaTextClass(effectiveTextPct)
            : "text-muted-foreground"
        }`}
      >
        {metricText}
      </span>
      {blockedByWeekly ? (
        <Badge variant="destructive-light" size="xs">
          Blocked
        </Badge>
      ) : null}
      {w.resetsAt ? <QuotaCountdown resetsAt={w.resetsAt} /> : null}
      {trailing}
    </div>
  );
}

function QuotaCountdown({ resetsAt }: { resetsAt: string }) {
  const nowMs = useQuotaClock();
  return (
    <span className="shrink-0 whitespace-nowrap tabular-nums text-[11px] text-muted-foreground">
      {nowMs ? `↻ ${formatResetWithDate(resetsAt, nowMs)}` : ""}
    </span>
  );
}

function WindowDetails({ window }: { window: UsageWindow }) {
  const nowMs = useQuotaClock();
  const pace = nowMs ? computeWindowPace(window, nowMs) : undefined;
  const daily = nowMs ? computeDailyBudget(window, nowMs) : undefined;
  return (
    <span>
      <strong className="text-foreground">{window.label}:</strong>{" "}
      quality={window.quality ?? "unknown"}
      {pace ? ` · pace=${pace.stage.replace(/_/g, " ")}` : ""}
      {daily?.dailyPercentBudget !== undefined ? ` · target=${daily.dailyPercentBudget}%/day` : ""}
    </span>
  );
}

export const QuotaTable = memo(function QuotaTable({
  title,
  description,
  entries,
  snapshots,
  monthlyPriceByAccount = {},
  privacyMode = false,
  refreshingIds,
  onRefresh,
  onConnect,
  onAccountMutated,
  onDisplayNameSaved,
  hiddenQuotaGroups,
  onHiddenQuotaGroupsChange,
  onManageVertexProjects,
}: QuotaTableProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [showUnusedVertex, setShowUnusedVertex] = useState(false);
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [showHiddenByProvider, setShowHiddenByProvider] = useState<Record<string, boolean>>({});
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const updateHiddenGroup = (
    providerId: string,
    rowKey: string,
    groupKey: string,
    scope: "account" | "provider",
  ) => {
    if (!onHiddenQuotaGroupsChange) return;
    const base: HiddenQuotaGroupsConfig = hiddenQuotaGroups ?? {
      byProvider: {},
      byAccount: {},
    };
    if (scope === "provider") {
      const existing = new Set(base.byProvider[providerId] ?? []);
      existing.add(groupKey);
      onHiddenQuotaGroupsChange({
        ...base,
        byProvider: { ...base.byProvider, [providerId]: Array.from(existing) },
      });
    } else {
      const existing = new Set(base.byAccount[rowKey] ?? []);
      existing.add(groupKey);
      onHiddenQuotaGroupsChange({
        ...base,
        byAccount: { ...base.byAccount, [rowKey]: Array.from(existing) },
      });
    }
  };

  const restoreHiddenGroup = (
    providerId: string,
    rowKey: string,
    groupKey: string,
  ) => {
    if (!onHiddenQuotaGroupsChange || !hiddenQuotaGroups) return;
    const nextProv = (hiddenQuotaGroups.byProvider[providerId] ?? []).filter(
      (k) => k !== groupKey,
    );
    const nextAcct = (hiddenQuotaGroups.byAccount[rowKey] ?? []).filter(
      (k) => k !== groupKey,
    );
    const byProvider = { ...hiddenQuotaGroups.byProvider };
    const byAccount = { ...hiddenQuotaGroups.byAccount };
    if (nextProv.length > 0) byProvider[providerId] = nextProv;
    else delete byProvider[providerId];
    if (nextAcct.length > 0) byAccount[rowKey] = nextAcct;
    else delete byAccount[rowKey];
    onHiddenQuotaGroupsChange({ byProvider, byAccount });
  };

  const groups = entries
    .map((entry) => ({
      entry,
      list: snapshots[entry.id] ?? [],
    }))
    .filter((g) => g.list.length > 0);

  async function handleRename(
    providerId: ProviderId,
    target: AccountManageTarget | undefined,
    rowKey: string,
  ) {
    const trimmed = editingLabel.trim();
    if (!trimmed) {
      setRenameError("Name cannot be empty");
      return;
    }
    setBusyKey(rowKey);
    setRenameError(null);
    try {
      if (target) {
        const endpoint =
          target.kind === "oauth"
            ? `/api/auth/${target.provider}`
            : `/api/keys/${target.uuid}`;
        const body =
          target.kind === "oauth"
            ? { id: target.uuid, label: trimmed }
            : { label: trimmed };
        const res = await fetchWithPasskeyRetry(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setRenameError(data.error ?? `Save failed (HTTP ${res.status})`);
          return;
        }
        setEditingKey(null);
        setRenameError(null);
        onDisplayNameSaved?.(rowKey, trimmed);
        onAccountMutated?.(providerId);
        return;
      }

      // Local / discovered account: persist display name override in settings.json
      const res = await fetchWithPasskeyRetry("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountDisplayNames: { [rowKey]: trimmed } }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setRenameError(data.error ?? `Save failed (HTTP ${res.status})`);
        return;
      }
      setEditingKey(null);
      setRenameError(null);
      onDisplayNameSaved?.(rowKey, trimmed);
    } catch (error) {
      setRenameError(
        error instanceof Error ? error.message : "Failed to save account name",
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDisconnect(
    providerId: ProviderId,
    target: AccountManageTarget,
    rowKey: string,
  ) {
    setBusyKey(rowKey);
    try {
      const endpoint =
        target.kind === "oauth"
          ? `/api/auth/${target.provider}?id=${encodeURIComponent(target.uuid)}`
          : `/api/keys/${target.uuid}`;
      const res = await fetch(endpoint, { method: "DELETE" });
      if (res.ok) {
        onAccountMutated?.(providerId);
      }
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Frame>
      <FrameHeader className="py-3 text-left">
        <FrameTitle>{title}</FrameTitle>
        {description ? <FrameDescription>{description}</FrameDescription> : null}
      </FrameHeader>
      <FramePanel className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[210px]">Provider &amp; Account</TableHead>
              <TableHead className="w-[140px]">Plan &amp; Price</TableHead>
              <TableHead>Remaining Quotas &amp; Reset</TableHead>
              <TableHead className="w-[120px] text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map(({ entry, list }) => {
              const isCollapsed = Boolean(collapsed[entry.id]);
              const refreshing = Boolean(refreshingIds[entry.id]);
              const groupStatus = worstStatus(list);
              const showHidden = Boolean(showHiddenByProvider[entry.id]);

              // Accurate Vertex AI counts: accounts vs projects
              const isVertex = entry.id === "vertexai";
              const vertexAllHidden = Boolean(
                isVertex && list.length === 1 && list[0]?.raw?.vertex_all_hidden,
              );
              const vertexAccountsCount = isVertex
                ? Number(
                    list[0]?.raw?.vertex_total_accounts ??
                      new Set(list.map((s) => s.account.email).filter(Boolean)).size,
                  ) || 1
                : 0;
              const vertexTotalProjects = isVertex
                ? Number(list[0]?.raw?.vertex_total_projects ?? list.length)
                : 0;
              const vertexVisibleProjects = isVertex
                ? vertexAllHidden
                  ? 0
                  : list.length
                : 0;

              // Count hidden quota/model groups for this provider
              let hiddenGroupCount = 0;
              for (const snap of list) {
                const rk = `${entry.id}:${snap.account.id}`;
                if (entry.id === "antigravity") {
                  if (
                    snap.windows.some((w) => /gemini|argon/i.test(w.label)) &&
                    isGroupHidden(entry.id, rk, "gemini", hiddenQuotaGroups)
                  ) {
                    hiddenGroupCount += 1;
                  }
                  if (
                    snap.windows.some((w) => !/gemini|argon/i.test(w.label)) &&
                    isGroupHidden(entry.id, rk, "claude-gpt", hiddenQuotaGroups)
                  ) {
                    hiddenGroupCount += 1;
                  }
                } else if (snap.windows.length > 1) {
                  for (const w of snap.windows) {
                    if (isGroupHidden(entry.id, rk, w.id, hiddenQuotaGroups)) {
                      hiddenGroupCount += 1;
                    }
                  }
                }
              }

              // Order Vertex AI snapshots grouped by Google account
              const orderedList = isVertex
                ? [...list].sort((a, b) =>
                    (a.account.email ?? "").localeCompare(b.account.email ?? ""),
                  )
                : list;

              const unusedVertexCount = isVertex
                ? orderedList.filter(isUnusedVertexProject).length
                : 0;
              const visibleList =
                isVertex && !showUnusedVertex
                  ? orderedList.filter((s) => !isUnusedVertexProject(s))
                  : orderedList;

              return (
                <Fragment key={entry.id}>
                  <TableRow className="bg-muted/35 hover:bg-muted/55">
                    <TableCell colSpan={2} className="py-2">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsed((prev) => ({
                            ...prev,
                            [entry.id]: !prev[entry.id],
                          }))
                        }
                        className="flex w-full items-center gap-2 text-left"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="size-3.5 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="size-3.5 text-muted-foreground" />
                        )}
                        <ProviderLogo provider={entry.id} size="sm" />
                        <span className="text-sm font-medium">{entry.name}</span>
                        {isVertex ? (
                          <Badge variant="info-light" size="xs">
                            {vertexAccountsCount}{" "}
                            {vertexAccountsCount === 1 ? "account" : "accounts"} ·{" "}
                            {vertexVisibleProjects < vertexTotalProjects
                              ? `${vertexVisibleProjects}/${vertexTotalProjects}`
                              : vertexTotalProjects}{" "}
                            projects
                          </Badge>
                        ) : (
                          <Badge variant="info-light" size="xs">
                            {list.length} {list.length === 1 ? "acc" : "accs"}
                          </Badge>
                        )}
                        <Badge variant={statusVariant(groupStatus)} size="xs">
                          {groupStatus === "ok" ? "Ready" : groupStatus}
                        </Badge>
                      </button>
                    </TableCell>
                    <TableCell className="py-2 text-xs text-muted-foreground">
                      <div className="flex flex-wrap items-center gap-2">
                        {isCollapsed ? <span>Expand to inspect accounts</span> : null}
                        {hiddenGroupCount > 0 ? (
                          <Button
                            type="button"
                            size="xs"
                            variant={showHidden ? "secondary" : "ghost"}
                            className="h-6 px-2 text-[11px]"
                            onClick={() =>
                              setShowHiddenByProvider((prev) => ({
                                ...prev,
                                [entry.id]: !prev[entry.id],
                              }))
                            }
                          >
                            {showHidden ? (
                              <EyeOff className="mr-1 size-3" />
                            ) : (
                              <Eye className="mr-1 size-3" />
                            )}
                            {showHidden
                              ? "Hide hidden"
                              : `Show hidden (${hiddenGroupCount})`}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="py-2 text-right">
                      <div className="flex justify-end gap-1">
                        {isVertex && onManageVertexProjects ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            className="h-6 px-2 text-[11px]"
                            onClick={onManageVertexProjects}
                          >
                            <SlidersHorizontal className="mr-1 size-3" />
                            Manage Projects
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Refresh ${entry.name}`}
                          disabled={refreshing}
                          onClick={() => onRefresh(entry.id)}
                        >
                          <RefreshCw
                            className={
                              refreshing ? "size-3.5 animate-spin" : "size-3.5"
                            }
                          />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Add ${entry.name} account`}
                          onClick={() => onConnect(entry.id)}
                        >
                          <Plus className="size-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>

                  {!isCollapsed && vertexAllHidden ? (
                    <TableRow>
                      <TableCell
                        colSpan={4}
                        className="py-3 pl-7 text-xs text-muted-foreground"
                      >
                        All {vertexTotalProjects} Vertex AI projects are currently hidden. Click{" "}
                        <button
                          type="button"
                          onClick={onManageVertexProjects}
                          className="font-medium text-foreground underline underline-offset-2"
                        >
                          Manage Projects
                        </button>{" "}
                        to restore monitoring.
                      </TableCell>
                    </TableRow>
                  ) : !isCollapsed
                    ? visibleList.map((snapshot, idx) => {
                        const rowKey = `${entry.id}:${snapshot.account.id}`;
                        const prevAccountEmail =
                          idx > 0 ? visibleList[idx - 1]?.account.email : undefined;
                        const showVertexAccountGroupHeader =
                          isVertex &&
                          Boolean(snapshot.account.email) &&
                          snapshot.account.email !== prevAccountEmail;
                        const manageTarget = resolveManageTarget(
                          entry.id,
                          snapshot.account.id,
                        );
                        const isEditing = editingKey === rowKey;
                        const isBusy = busyKey === rowKey;
                        const isExpanded = Boolean(expandedDetails[rowKey]);
                        const weeklyBlocked = isWeeklyBlockingFiveHour(
                          snapshot.windows,
                        );
                        const allExhausted =
                          snapshot.status === "ok" &&
                          snapshot.windows.length > 0 &&
                          snapshot.windows.every(
                            (w) =>
                              w.usedPercent !== undefined && w.usedPercent >= 100,
                          );

                        const rawPriceLabel =
                          monthlyPriceByAccount[rowKey] ??
                          monthlyPriceByAccount[`${entry.id}:${snapshot.account.label}`] ??
                          monthlyPriceByAccount[`provider:${entry.id}`] ??
                          "—";
                        const priceLabel =
                          rawPriceLabel === "—"
                            ? "—"
                            : maskMoney(rawPriceLabel, privacyMode);

                        // Group Antigravity windows into Gemini vs Claude/GPT
                        const geminiWindows =
                          entry.id === "antigravity"
                            ? snapshot.windows.filter((w) =>
                                /gemini|argon/i.test(w.label),
                              )
                            : [];
                        const claudeGptWindows =
                          entry.id === "antigravity"
                            ? snapshot.windows.filter(
                                (w) => !/gemini|argon/i.test(w.label),
                              )
                            : [];

                        return (
                          <Fragment key={rowKey}>
                            {showVertexAccountGroupHeader ? (
                              <TableRow className="bg-muted/15 hover:bg-muted/15">
                                <TableCell
                                  colSpan={4}
                                  className="py-1.5 pl-7 text-[11px] font-medium text-muted-foreground"
                                >
                                  Google Cloud · {privacyMode ? "•••" : snapshot.account.email}
                                </TableCell>
                              </TableRow>
                            ) : null}
                            <TableRow>
                              <TableCell className="pl-7 align-top">
                                {isEditing ? (
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-1">
                                      <Input
                                        value={editingLabel}
                                        autoFocus
                                        onChange={(e) => {
                                          setEditingLabel(e.target.value);
                                          if (renameError) setRenameError(null);
                                        }}
                                        className="h-7 text-xs"
                                        disabled={isBusy}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            void handleRename(
                                              entry.id,
                                              manageTarget,
                                              rowKey,
                                            );
                                          }
                                          if (e.key === "Escape") {
                                            e.preventDefault();
                                            setEditingKey(null);
                                            setRenameError(null);
                                          }
                                        }}
                                      />
                                      <Button
                                        type="button"
                                        size="icon-xs"
                                        variant="ghost"
                                        aria-label="Save account name"
                                        disabled={isBusy}
                                        onClick={() =>
                                          void handleRename(
                                            entry.id,
                                            manageTarget,
                                            rowKey,
                                          )
                                        }
                                      >
                                        <Check className="size-3.5 text-emerald-600" />
                                      </Button>
                                      <Button
                                        type="button"
                                        size="icon-xs"
                                        variant="ghost"
                                        aria-label="Cancel rename"
                                        disabled={isBusy}
                                        onClick={() => {
                                          setEditingKey(null);
                                          setRenameError(null);
                                        }}
                                      >
                                        <X className="size-3.5" />
                                      </Button>
                                    </div>
                                    {renameError ? (
                                      <p className="text-[11px] text-destructive">
                                        {renameError}
                                      </p>
                                    ) : null}
                                  </div>
                                ) : (
                                  <div className="space-y-0.5">
                                    <div className="truncate text-xs font-medium text-foreground">
                                      {privacyMode
                                        ? shortAccountName(snapshot)
                                        : isVertex && snapshot.raw?.project_name
                                          ? String(snapshot.raw.project_name)
                                          : isVertex && snapshot.raw?.project
                                            ? String(snapshot.raw.project)
                                            : shortAccountName(snapshot)}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1">
                                      <Badge
                                        variant={statusVariant(snapshot.status)}
                                        size="xs"
                                      >
                                        {snapshot.status === "ok"
                                          ? "Auth OK"
                                          : snapshot.status}
                                      </Badge>
                                      {allExhausted && (
                                        <Badge variant="warning-light" size="xs">
                                          Quota 0%
                                        </Badge>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </TableCell>

                              <TableCell className="align-top">
                                <div className="text-xs font-medium">
                                  {snapshot.account.plan ??
                                    (entry.category === "subscription"
                                      ? "Subscription"
                                      : "API")}
                                </div>
                                <div className="text-[11px] tabular-nums text-muted-foreground">
                                  {priceLabel === "—" ? "—" : `${priceLabel}/mo`}
                                </div>
                              </TableCell>

                              <TableCell className="align-top whitespace-normal break-words">
                                {snapshot.status !== "ok" ? (
                                  <p className="max-w-md whitespace-normal break-words text-xs text-muted-foreground">
                                    {snapshot.message ?? "Unavailable"}
                                  </p>
                                ) : snapshot.windows.length === 0 ? (
                                  <span className="text-xs text-muted-foreground">
                                    Connected (no quota windows)
                                  </span>
                                ) : entry.id === "antigravity" ? (
                                  <div className="space-y-2">
                                    {(
                                      [
                                        {
                                          key: "gemini",
                                          label: "Gemini",
                                          windows: geminiWindows,
                                        },
                                        {
                                          key: "claude-gpt",
                                          label: "Claude / GPT",
                                          windows: claudeGptWindows,
                                        },
                                      ] as const
                                    ).map((grp) => {
                                      if (grp.windows.length === 0) return null;
                                      const hidden = isGroupHidden(
                                        entry.id,
                                        rowKey,
                                        grp.key,
                                        hiddenQuotaGroups,
                                      );
                                      if (hidden && !showHidden) return null;
                                      return (
                                        <div
                                          key={grp.key}
                                          className={
                                            hidden
                                              ? "space-y-1 rounded border border-dashed p-1.5 opacity-60"
                                              : "space-y-1"
                                          }
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                              {grp.label}
                                              {hidden ? " (hidden)" : ""}
                                            </div>
                                            {hidden ? (
                                              <Button
                                                type="button"
                                                size="xs"
                                                variant="ghost"
                                                className="h-5 px-1.5 text-[10px]"
                                                onClick={() =>
                                                  restoreHiddenGroup(
                                                    entry.id,
                                                    rowKey,
                                                    grp.key,
                                                  )
                                                }
                                              >
                                                <Eye className="mr-1 size-3" />
                                                Restore
                                              </Button>
                                            ) : onHiddenQuotaGroupsChange ? (
                                              <HideGroupMenu
                                                providerName={entry.name}
                                                groupLabel={grp.label}
                                                onHideAccount={() =>
                                                  updateHiddenGroup(
                                                    entry.id,
                                                    rowKey,
                                                    grp.key,
                                                    "account",
                                                  )
                                                }
                                                onHideProvider={() =>
                                                  updateHiddenGroup(
                                                    entry.id,
                                                    rowKey,
                                                    grp.key,
                                                    "provider",
                                                  )
                                                }
                                              />
                                            ) : null}
                                          </div>
                                          {grp.windows.map((w) => (
                                            <CompactQuotaRow
                                              key={w.id}
                                              provider={entry.id}
                                              w={w}

                                              blockedByWeekly={
                                                weeklyBlocked && w.kind === "session_5h"
                                              }
                                            />
                                          ))}
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <div className="space-y-1.5">
                                    {weeklyBlocked && (
                                      <Badge
                                        variant="destructive-light"
                                        size="xs"
                                        className="mb-1"
                                      >
                                        <AlertTriangle className="size-3" />
                                        Weekly quota blocks 5h window
                                      </Badge>
                                    )}
                                    {snapshot.windows.map((w) => {
                                      const canHide = snapshot.windows.length > 1;
                                      const hidden =
                                        canHide &&
                                        isGroupHidden(
                                          entry.id,
                                          rowKey,
                                          w.id,
                                          hiddenQuotaGroups,
                                        );
                                      if (hidden && !showHidden) return null;
                                      return (
                                        <div
                                          key={w.id}
                                          className={
                                            hidden
                                              ? "rounded border border-dashed px-1.5 py-0.5 opacity-60"
                                              : undefined
                                          }
                                        >
                                          <CompactQuotaRow
                                            provider={entry.id}
                                            w={w}

                                            blockedByWeekly={
                                              weeklyBlocked && w.kind === "session_5h"
                                            }
                                            trailing={
                                              hidden ? (
                                                <Button
                                                  type="button"
                                                  size="xs"
                                                  variant="ghost"
                                                  className="h-5 px-1.5 text-[10px]"
                                                  onClick={() =>
                                                    restoreHiddenGroup(
                                                      entry.id,
                                                      rowKey,
                                                      w.id,
                                                    )
                                                  }
                                                >
                                                  <Eye className="mr-1 size-3" />
                                                  Restore
                                                </Button>
                                              ) : canHide && onHiddenQuotaGroupsChange ? (
                                                <HideGroupMenu
                                                  providerName={entry.name}
                                                  groupLabel={shortWindowLabel(
                                                    entry.id,
                                                    w,
                                                  )}
                                                  onHideAccount={() =>
                                                    updateHiddenGroup(
                                                      entry.id,
                                                      rowKey,
                                                      w.id,
                                                      "account",
                                                    )
                                                  }
                                                  onHideProvider={() =>
                                                    updateHiddenGroup(
                                                      entry.id,
                                                      rowKey,
                                                      w.id,
                                                      "provider",
                                                    )
                                                  }
                                                />
                                              ) : undefined
                                            }
                                          />
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </TableCell>

                              <TableCell className="align-top text-right">
                                <div className="flex justify-end gap-1">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    title="Details (email, pacing, quality)"
                                    aria-label={`Details ${snapshot.account.label}`}
                                    onClick={() =>
                                      setExpandedDetails((prev) => ({
                                        ...prev,
                                        [rowKey]: !prev[rowKey],
                                      }))
                                    }
                                  >
                                    <Info className="size-3.5" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`Rename ${snapshot.account.label}`}
                                    disabled={isBusy}
                                    onClick={() => {
                                      setEditingKey(rowKey);
                                      setEditingLabel(snapshot.account.label);
                                      setRenameError(null);
                                    }}
                                  >
                                    <Pencil className="size-3.5" />
                                  </Button>
                                  {manageTarget ? (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      aria-label={`Disconnect ${snapshot.account.label}`}
                                      disabled={isBusy}
                                      onClick={() =>
                                        void handleDisconnect(
                                          entry.id,
                                          manageTarget,
                                          rowKey,
                                        )
                                      }
                                    >
                                      <Trash2 className="size-3.5 text-destructive" />
                                    </Button>
                                  ) : null}
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`Reconnect ${snapshot.account.label}`}
                                    onClick={() => onConnect(entry.id)}
                                  >
                                    <RotateCcw className="size-3.5" />
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>

                            {isExpanded && (
                              <TableRow className="bg-muted/20">
                                <TableCell colSpan={4} className="py-2.5 pl-7 text-xs">
                                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-muted-foreground">
                                    <span>
                                      <strong className="text-foreground">Account:</strong>{" "}
                                      {snapshot.account.email ?? snapshot.account.label} (
                                      {snapshot.account.id})
                                    </span>
                                    <span>
                                      <strong className="text-foreground">Fetched:</strong>{" "}
                                      {snapshot.fetchedAt.slice(0, 19).replace("T", " ")}
                                    </span>
                                    {snapshot.windows.map((w) => <WindowDetails key={w.id} window={w} />)}
                                  </div>
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        );
                      })
                    : null}

                  {!isCollapsed && isVertex && !vertexAllHidden && unusedVertexCount > 0 ? (
                    <TableRow className="bg-muted/15 hover:bg-muted/30">
                      <TableCell colSpan={4} className="py-1.5 pl-7">
                        <button
                          type="button"
                          onClick={() => setShowUnusedVertex((v) => !v)}
                          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                        >
                          {showUnusedVertex ? (
                            <ChevronDown className="size-3.5" />
                          ) : (
                            <ChevronRight className="size-3.5" />
                          )}
                          <span>
                            {showUnusedVertex
                              ? `Hide ${unusedVertexCount} unused projects`
                              : `${unusedVertexCount} unused projects`}
                          </span>
                        </button>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </FramePanel>
    </Frame>
  );
});
