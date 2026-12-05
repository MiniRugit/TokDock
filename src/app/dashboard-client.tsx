"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Eye, EyeOff, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { ConnectAccountDialog } from "@/components/connect-account-dialog";
import { KpiStrip, type NextResetInfo } from "@/components/dashboard/kpi-strip";
import { ManageVertexProjectsDialog } from "@/components/dashboard/manage-vertex-projects-dialog";
import {
  PROVIDER_CATALOG,
} from "@/components/dashboard/provider-catalog";
import { formatCountdown, overallProviderStatus } from "@/components/dashboard/provider-card";
import { QuotaTable, type HiddenQuotaGroupsConfig } from "@/components/dashboard/quota-table";
import { usePrivacy } from "@/components/privacy-provider";
import { SnapshotAge, useProviderCacheUpdates, useQuotaClock } from "@/components/provider-cache-updates";
import { Skeleton } from "@/components/ui/skeleton";
import { ProviderLogo } from "@/components/provider-logo";
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert";
import { Badge } from "@/components/reui/badge";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/reui/frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  fetchWithPasskeyRetry,
} from "@/lib/auth/passkey-client";
import type { ProviderId, ProviderSnapshot } from "@/lib/providers/types";
import { applyPrivacyMask } from "@/lib/settings/privacy";
import type { ProviderOutageStatus } from "@/lib/status/provider-status";

type SnapshotMap = Partial<Record<ProviderId, ProviderSnapshot[]>>;

const UsageHistoryChart = dynamic(
  () => import("@/components/dashboard/usage-history-chart").then((module) => module.UsageHistoryChart),
  { loading: () => <Skeleton className="h-64 w-full" /> },
);

export function DashboardClient() {
  const { privacyMode, togglePrivacy } = usePrivacy();
  const nowMs = useQuotaClock();
  const [snapshots, setSnapshots] = useState<SnapshotMap>({});
  const [loading, setLoading] = useState(true);
  const [refreshingIds, setRefreshingIds] = useState<Record<string, boolean>>(
    {},
  );
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [revision, setRevision] = useState<number | null>();
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [snapshotError, setSnapshotError] = useState(false);
  const [estimatedApiValueUsd, setEstimatedApiValueUsd] = useState<number | null>(null);
  const [outages, setOutages] = useState<ProviderOutageStatus[]>([]);
  const [unconfiguredQuery, setUnconfiguredQuery] = useState("");
  const [unconfiguredCategory, setUnconfiguredCategory] = useState<
    "all" | "subscription" | "api" | "local"
  >("all");
  const [monthlyPriceByAccount, setMonthlyPriceByAccount] = useState<
    Record<string, string>
  >({});
  const [accountDisplayNames, setAccountDisplayNames] = useState<
    Record<string, string>
  >({});
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectProvider, setConnectProvider] =
    useState<ProviderId>("antigravity");
  const [manageVertexOpen, setManageVertexOpen] = useState(false);
  const [hiddenQuotaGroups, setHiddenQuotaGroups] =
    useState<HiddenQuotaGroupsConfig>({ byProvider: {}, byAccount: {} });
  const prevWindowUsageRef = useRef<Map<string, number>>(new Map());

  const notifyQuotaTransitions = useCallback((nextMap: SnapshotMap) => {
    const browserAlertsEnabled =
      typeof window !== "undefined" &&
      window.localStorage.getItem("tokenscope_browser_alerts") === "1" &&
      "Notification" in window &&
      Notification.permission === "granted";

    const nextCache = new Map<string, number>();

    for (const [providerId, list] of Object.entries(nextMap)) {
      for (const snap of list ?? []) {
        if (snap.status !== "ok") continue;
        for (const win of snap.windows) {
          if (win.usedPercent === undefined) continue;
          const key = `${providerId}:${snap.account.id}:${win.id}`;
          const prev = prevWindowUsageRef.current.get(key);
          nextCache.set(key, win.usedPercent);

          if (prev !== undefined) {
            if (prev < 90 && win.usedPercent >= 90) {
              const title = `${snap.account.label} · ${win.label} at ${win.usedPercent}%`;
              toast.warning(title);
              if (browserAlertsEnabled) {
                new Notification("TokDock Quota Warning", { body: title });
              }
            } else if (prev >= 90 && win.usedPercent < 80) {
              const title = `${snap.account.label} · ${win.label} recovered (${win.usedPercent}% used)`;
              toast.success(title);
              if (browserAlertsEnabled) {
                new Notification("TokDock Quota Recovered", { body: title });
              }
            }
          }
        }
      }
    }

    prevWindowUsageRef.current = nextCache;
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [settingsRes, statusRes, subsRes, projectsRes] = await Promise.all([
        fetch("/api/settings", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/status", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/subscriptions", { cache: "no-store" })
          .then((r) =>
            r.ok
              ? (r.json() as Promise<{
                  subscriptions?: Array<{
                    provider: string;
                    accountId: string;
                    accountLabel: string;
                    pricePaid: number;
                    currency: string;
                    billingCycle: string;
                  }>;
                }>)
              : null,
          )
          .catch(() => null),
        fetch("/api/analytics/projects?days=30", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() as Promise<{ totalEstimatedApiUsd?: number }> : null))
          .catch(() => null),
      ]);
      if (typeof projectsRes?.totalEstimatedApiUsd === "number") {
        setEstimatedApiValueUsd(projectsRes.totalEstimatedApiUsd);
      }
      if (
        settingsRes?.settings?.accountDisplayNames &&
        typeof settingsRes.settings.accountDisplayNames === "object"
      ) {
        setAccountDisplayNames(
          settingsRes.settings.accountDisplayNames as Record<string, string>,
        );
      }
      if (
        settingsRes?.settings?.hiddenQuotaGroups &&
        typeof settingsRes.settings.hiddenQuotaGroups === "object"
      ) {
        const hqg = settingsRes.settings.hiddenQuotaGroups as Partial<HiddenQuotaGroupsConfig>;
        setHiddenQuotaGroups({
          byProvider: hqg.byProvider ?? {},
          byAccount: hqg.byAccount ?? {},
        });
      }
      if (Array.isArray(statusRes?.statuses)) {
        setOutages(
          (statusRes.statuses as ProviderOutageStatus[]).filter(
            (s) => s.degraded,
          ),
        );
      }
      if (Array.isArray(subsRes?.subscriptions)) {
        const priceMap: Record<string, string> = {};
        const countByProvider = new Map<string, number>();
        for (const sub of subsRes.subscriptions) {
          countByProvider.set(
            sub.provider,
            (countByProvider.get(sub.provider) ?? 0) + 1,
          );
        }
        for (const sub of subsRes.subscriptions) {
          const sym =
            sub.currency === "EUR" ? "€" : sub.currency === "GBP" ? "£" : "$";
          const monthly =
            sub.billingCycle === "yearly" ? sub.pricePaid / 12 : sub.pricePaid;
          const formatted = `${sym}${monthly.toFixed(2)}`;
          priceMap[`${sub.provider}:${sub.accountId}`] = formatted;
          priceMap[`${sub.provider}:${sub.accountLabel}`] = formatted;
          if (countByProvider.get(sub.provider) === 1) {
            priceMap[`provider:${sub.provider}`] = formatted;
          }
        }
        setMonthlyPriceByAccount(priceMap);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Load failed");
    }
  }, []);

  useProviderCacheUpdates(setRevision);

  useEffect(() => {
    if (revision === undefined) return;
    const controller = new AbortController();
    fetch("/api/provider-cache", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not read quota snapshot");
        return await response.json() as { updatedAt: number | null; dataUpdatedAt: number | null; snapshots: SnapshotMap };
      })
      .then((snapshot) => {
        if (controller.signal.aborted) return;
        notifyQuotaTransitions(snapshot.snapshots);
        setSnapshots(snapshot.snapshots);
        setUpdatedAt(snapshot.dataUpdatedAt);
        setLoading(snapshot.updatedAt === null);
        setSnapshotError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSnapshotError(true);
      });
    return () => controller.abort();
  }, [revision, privacyMode, notifyQuotaTransitions]);

  const refreshOne = useCallback(async (id: ProviderId) => {
    setRefreshingIds((prev) => ({ ...prev, [id]: true }));
    try {
      const response = await fetch(`/api/provider-cache?provider=${id}`, { method: "POST" });
      if (!response.ok) throw new Error("Could not refresh provider");
    } catch {
      toast.error("Could not refresh provider");
    } finally {
      setRefreshingIds((prev) => ({ ...prev, [id]: false }));
    }
  }, []);

  useEffect(() => {
    const boot = window.setTimeout(() => void loadAll(), 0);
    return () => window.clearTimeout(boot);
  }, [loadAll]);

  const refreshAll = async () => {
    setRefreshingAll(true);
    try {
      const response = await fetch("/api/provider-cache", { method: "POST" });
      if (!response.ok) throw new Error("Could not refresh quotas");
      await loadAll();
    } catch {
      toast.error("Could not refresh quotas");
    } finally {
      setRefreshingAll(false);
    }
  };

  const openConnectFor = useCallback((id: ProviderId) => {
    setConnectProvider(id);
    setConnectOpen(true);
  }, []);
  const openVertexProjects = useCallback(() => setManageVertexOpen(true), []);

  const displayedSnapshots = useMemo(() => {
    const named: SnapshotMap = {};
    for (const [key, list] of Object.entries(snapshots)) {
      named[key as ProviderId] = list?.map((snap) => {
        const override = accountDisplayNames[`${key}:${snap.account.id}`];
        const withName = override
          ? { ...snap, account: { ...snap.account, label: override } }
          : snap;
        return privacyMode ? applyPrivacyMask(withName) : withName;
      });
    }
    return named;
  }, [accountDisplayNames, privacyMode, snapshots]);

  const handleDisplayNameSaved = useCallback(
    (rowKey: string, label: string) => {
      setAccountDisplayNames((prev) => ({ ...prev, [rowKey]: label }));
    },
    [],
  );

  const handleHiddenQuotaGroupsChange = useCallback(
    async (next: HiddenQuotaGroupsConfig) => {
      setHiddenQuotaGroups(next);
      try {
        const res = await fetchWithPasskeyRetry("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hiddenQuotaGroups: next }),
        });
        if (!res.ok) {
          toast.error("Failed to save visibility preferences");
        }
      } catch {
        toast.error("Failed to save visibility preferences");
      }
    },
    [],
  );

  const connectedEntries = useMemo(
    () =>
      PROVIDER_CATALOG.filter((entry) => {
        const st = overallProviderStatus(snapshots[entry.id] ?? []);
        return st === "ok" || st === "partial";
      }),
    [snapshots],
  );

  const attentionOrUnconfigured = useMemo(
    () =>
      PROVIDER_CATALOG.filter((entry) => {
        const st = overallProviderStatus(snapshots[entry.id] ?? []);
        return st !== "ok" && st !== "partial";
      }),
    [snapshots],
  );

  const connectedSubs = useMemo(
    () => connectedEntries.filter((e) => e.category === "subscription"),
    [connectedEntries],
  );
  const connectedApis = useMemo(
    () => connectedEntries.filter((e) => e.category === "api_quota"),
    [connectedEntries],
  );

  const kpis = useMemo(() => {
    let activeApiAccounts = 0;
    for (const entry of connectedApis) {
      activeApiAccounts += (snapshots[entry.id] ?? []).filter(
        (s) => s.status === "ok",
      ).length;
    }

    let earliestMs = Infinity;
    let nextReset: NextResetInfo | null = null;
    if (nowMs > 0) {
      for (const entry of connectedEntries) {
        for (const snap of snapshots[entry.id] ?? []) {
          if (snap.status !== "ok") continue;
          for (const win of snap.windows) {
            if (!win.resetsAt) continue;
            const ts = Date.parse(win.resetsAt);
            if (!Number.isFinite(ts) || ts <= nowMs) continue;
            if (ts < earliestMs) {
              earliestMs = ts;
              const winTag =
                win.kind === "session_5h"
                  ? "5h"
                  : win.kind === "weekly"
                    ? "Weekly"
                    : win.label;
              nextReset = {
                countdown: formatCountdown(win.resetsAt, nowMs),
                label: `${entry.name} · ${winTag}`,
              };
            }
          }
        }
      }
    }

    return {
      connectedSubs: connectedSubs.length,
      activeApiAccounts,
      activeApiProviders: connectedApis.length,
      nextReset,
    };
  }, [connectedSubs.length, connectedApis, connectedEntries, snapshots, nowMs]);

  return (
    <AppShell onAccountConnected={(id) => void refreshOne(id)}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              AI Quota &amp; Subscription Monitor
            </h1>
            <span className="text-xs text-muted-foreground">
              <SnapshotAge updatedAt={updatedAt} />
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={privacyMode ? "secondary" : "outline"}
              onClick={() => void togglePrivacy()}
            >
              {privacyMode ? (
                <EyeOff className="size-4" aria-hidden="true" />
              ) : (
                <Eye className="size-4" aria-hidden="true" />
              )}
              {privacyMode ? "Privacy On" : "Privacy"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void refreshAll()}
              disabled={refreshingAll}
            >
              <RefreshCw
                className={refreshingAll ? "size-4 animate-spin" : "size-4"}
                aria-hidden="true"
              />
              Refresh all
            </Button>
            <Button
              type="button"
              onClick={() => openConnectFor("antigravity")}
            >
              <Plus className="size-4" aria-hidden="true" />
              Connect Account
            </Button>
          </div>
        </div>

        <KpiStrip
          connectedSubscriptions={kpis.connectedSubs}
          activeApiAccounts={kpis.activeApiAccounts}
          activeApiProviders={kpis.activeApiProviders}
          estimatedApiValueUsd={estimatedApiValueUsd}
          nextReset={kpis.nextReset}
          privacyMode={privacyMode}
        />

        {outages.length > 0 ? (
          <Alert variant="warning">
            <AlertTriangle className="size-4" />
            <AlertTitle>Provider Service Degradation Detected</AlertTitle>
            <AlertDescription>
              {outages
                .map((o) => `${o.name}: ${o.description} (${o.indicator})`)
                .join(" · ")}
            </AlertDescription>
          </Alert>
        ) : null}

        {loading ? (
          <div className="grid gap-3" aria-busy={!snapshotError} aria-label="Loading quotas">
            {snapshotError ? <p role="alert">Could not read the quota snapshot.</p> : null}
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        ) : (
          <Tabs defaultValue="all" className="space-y-4">
            <TabsList className="h-auto max-w-full flex-wrap justify-start">
              <TabsTrigger value="all" className="gap-2">
                Connected
                <Badge variant="success-light" size="xs">
                  {connectedEntries.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="subscriptions" className="gap-2">
                Subscriptions
                <Badge variant="outline" size="xs">
                  {connectedSubs.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="api-quotas" className="gap-2">
                API Quotas
                <Badge variant="outline" size="xs">
                  {connectedApis.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="history">Usage History</TabsTrigger>
            </TabsList>

            <TabsContent value="all" className="space-y-6">
              {connectedEntries.length > 0 ? (
                <QuotaTable
                  title="Connected Accounts & Active Quotas"
                  entries={connectedEntries}
                  snapshots={displayedSnapshots}
                  monthlyPriceByAccount={monthlyPriceByAccount}
                  privacyMode={privacyMode}
                  refreshingIds={refreshingIds}
                  onRefresh={refreshOne}
                  onConnect={openConnectFor}
                  onAccountMutated={refreshOne}
                  onDisplayNameSaved={handleDisplayNameSaved}
                  hiddenQuotaGroups={hiddenQuotaGroups}
                  onHiddenQuotaGroupsChange={handleHiddenQuotaGroupsChange}
                  onManageVertexProjects={openVertexProjects}
                />
              ) : (
                <Frame>
                  <FrameHeader className="text-left">
                    <FrameTitle>No connected providers yet</FrameTitle>
                  </FrameHeader>
                </Frame>
              )}
            </TabsContent>

            <TabsContent value="subscriptions" className="space-y-6">
              {connectedSubs.length > 0 ? (
                <QuotaTable
                  title="Active Subscriptions"
                  entries={connectedSubs}
                  snapshots={displayedSnapshots}
                  monthlyPriceByAccount={monthlyPriceByAccount}
                  privacyMode={privacyMode}
                  refreshingIds={refreshingIds}
                  onRefresh={refreshOne}
                  onConnect={openConnectFor}
                  onAccountMutated={refreshOne}
                  onDisplayNameSaved={handleDisplayNameSaved}
                  hiddenQuotaGroups={hiddenQuotaGroups}
                  onHiddenQuotaGroupsChange={handleHiddenQuotaGroupsChange}
                  onManageVertexProjects={openVertexProjects}
                />
              ) : (
                <Frame>
                  <FrameHeader className="text-left">
                    <FrameTitle>No active subscriptions</FrameTitle>
                  </FrameHeader>
                </Frame>
              )}
            </TabsContent>

            <TabsContent value="api-quotas" className="space-y-6">
              {connectedApis.length > 0 ? (
                <QuotaTable
                  title="Active API Quotas & Credits"
                  entries={connectedApis}
                  snapshots={displayedSnapshots}
                  monthlyPriceByAccount={monthlyPriceByAccount}
                  privacyMode={privacyMode}
                  refreshingIds={refreshingIds}
                  onRefresh={refreshOne}
                  onConnect={openConnectFor}
                  onAccountMutated={refreshOne}
                  onDisplayNameSaved={handleDisplayNameSaved}
                  hiddenQuotaGroups={hiddenQuotaGroups}
                  onHiddenQuotaGroupsChange={handleHiddenQuotaGroupsChange}
                  onManageVertexProjects={openVertexProjects}
                />
              ) : (
                <Frame>
                  <FrameHeader className="text-left">
                    <FrameTitle>No active API accounts</FrameTitle>
                  </FrameHeader>
                </Frame>
              )}
            </TabsContent>

            <TabsContent value="history">
              <UsageHistoryChart />
            </TabsContent>
          </Tabs>
        )}

        {!loading && attentionOrUnconfigured.length > 0 ? (
          <Frame className="[content-visibility:auto] [contain-intrinsic-size:auto_24rem]">
            <FrameHeader className="flex flex-row flex-wrap items-center justify-between gap-3 py-3 text-left">
              <div>
                <FrameTitle>
                  Available Providers ({attentionOrUnconfigured.length})
                </FrameTitle>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  placeholder="Search providers..."
                  value={unconfiguredQuery}
                  onChange={(e) => setUnconfiguredQuery(e.target.value)}
                  className="h-8 w-44 text-xs"
                />
                <div className="flex rounded-lg border bg-muted/40 p-0.5 text-xs">
                  {(
                    [
                      ["all", "All"],
                      ["subscription", "Subscriptions"],
                      ["api", "API"],
                      ["local", "Local / Free"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setUnconfiguredCategory(val)}
                      className={`rounded-md px-2 py-1 font-medium transition ${
                        unconfiguredCategory === val
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </FrameHeader>
            <FramePanel className="grid gap-2.5 p-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {attentionOrUnconfigured
                .filter((entry) => {
                  const q = unconfiguredQuery.trim().toLowerCase();
                  if (q && !entry.name.toLowerCase().includes(q)) return false;
                  if (unconfiguredCategory === "subscription") {
                    return entry.category === "subscription";
                  }
                  if (unconfiguredCategory === "api") {
                    return entry.category === "api_quota";
                  }
                  if (unconfiguredCategory === "local") {
                    return entry.id === "ollama" || entry.id === "opencode";
                  }
                  return true;
                })
                .map((entry) => {
                  const firstSnap = snapshots[entry.id]?.[0];
                  const expired = firstSnap?.status === "auth_expired";
                  return (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2 font-medium">
                        <ProviderLogo provider={entry.id} size="sm" />
                        <span className="truncate">{entry.name}</span>
                      </div>
                      <Button
                        type="button"
                        variant={expired ? "destructive" : "outline"}
                        size="xs"
                        onClick={() => openConnectFor(entry.id)}
                      >
                        {expired ? "Reconnect" : "Connect"}
                      </Button>
                    </div>
                  );
                })}
            </FramePanel>
          </Frame>
        ) : null}
      </div>

      <ConnectAccountDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        initialProvider={connectProvider}
        onConnected={(id) => void refreshOne(id)}
      />

      <ManageVertexProjectsDialog
        open={manageVertexOpen}
        onOpenChange={setManageVertexOpen}
        onSaved={() => void refreshOne("vertexai")}
      />
    </AppShell>
  );
}
