"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CreditCard,
  Download,
  EyeOff,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { usePrivacy } from "@/components/privacy-provider";
import { Badge } from "@/components/reui/badge";
import {
  Frame,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/reui/frame";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetchWithPasskeyRetry } from "@/lib/auth/passkey-client";
import { PROVIDER_IDS, type ProviderId } from "@/lib/providers/types";
import { maskText } from "@/lib/settings/privacy";
import type { SubscriptionDraft } from "@/lib/subscriptions/drafts";
import type {
  DataCoverage,
  RoiRange,
  RoiReport,
  SubscriptionRoiItem,
} from "@/lib/subscriptions/roi";
import type {
  BillingCycle,
  SubscriptionCurrency,
  SubscriptionRecord,
} from "@/lib/subscriptions/store";

const RANGES: Array<{ value: RoiRange; label: string }> = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 Days" },
  { value: "month", label: "30 Days" },
  { value: "year", label: "1 Year" },
  { value: "all", label: "All Time" },
];

const USD_TO_EUR_DISPLAY = 0.92;

function formatMoney(
  usdValue: number,
  currency: "EUR" | "USD",
  privacyMode: boolean,
): string {
  const sym = currency === "EUR" ? "€" : "$";
  if (privacyMode) return `${sym}•••`;
  const converted = currency === "EUR" ? usdValue * USD_TO_EUR_DISPLAY : usdValue;
  return `${sym}${converted.toFixed(2)}`;
}

function coverageBadge(coverage: DataCoverage) {
  switch (coverage) {
    case "full_tokens":
      return <Badge variant="success-light">Full Tokens</Badge>;
    case "quota_only":
      return <Badge variant="info-light">Quota % Only</Badge>;
    case "manual_only":
      return <Badge variant="outline">Manual Only</Badge>;
  }
}

interface SubFormState {
  id?: string;
  provider: ProviderId;
  accountId: string;
  accountLabel: string;
  planName: string;
  billingCycle: BillingCycle;
  pricePaid: string;
  listPrice: string;
  renewalPrice: string;
  currency: SubscriptionCurrency;
  taxVatPercent: string;
  discountPercent: string;
  renewsAt: string;
  sharedPoolGroup: string;
  isTrial: boolean;
  trialEndsAt: string;
}

const EMPTY_FORM: SubFormState = {
  provider: "codex",
  accountId: "local",
  accountLabel: "",
  planName: "",
  billingCycle: "monthly",
  pricePaid: "",
  listPrice: "",
  renewalPrice: "",
  currency: "EUR",
  taxVatPercent: "0",
  discountPercent: "0",
  renewsAt: "",
  sharedPoolGroup: "",
  isTrial: false,
  trialEndsAt: "",
};

export function SubscriptionsClient() {
  const { privacyMode: globalPrivacy } = usePrivacy();
  const [range, setRange] = useState<RoiRange>("month");
  const [displayCurrency, setDisplayCurrency] = useState<"EUR" | "USD">("EUR");
  const [report, setReport] = useState<RoiReport | null>(null);
  const [subs, setSubs] = useState<SubscriptionRecord[]>([]);
  const [drafts, setDrafts] = useState<SubscriptionDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"spend" | "api" | "delta">("delta");

  const [subDialogOpen, setSubDialogOpen] = useState(false);
  const [form, setForm] = useState<SubFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [paymentDialogSub, setPaymentDialogSub] =
    useState<SubscriptionRoiItem | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("20");
  const [paymentDate, setPaymentDate] = useState("");
  const [breakdownTab, setBreakdownTab] = useState<
    "byModel" | "byProvider" | "byAccount" | "byProject"
  >("byModel");
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [overrideModel, setOverrideModel] = useState<string | null>(null);
  const [overrideIn, setOverrideIn] = useState("2.0");
  const [overrideOut, setOverrideOut] = useState("10.0");
  const [overrideFree, setOverrideFree] = useState(false);

  const [receiptDialogOpen, setReceiptDialogOpen] = useState(false);
  const [receiptParsing, setReceiptParsing] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [receiptDraft, setReceiptDraft] = useState<{
    provider?: ProviderId;
    planName?: string;
    pricePaid?: number;
    currency: SubscriptionCurrency;
    taxVatPercent?: number;
    billingCycle: BillingCycle;
    isTrial: boolean;
    confidence: string;
    extractedTextPreview: string;
    notes: string[];
  } | null>(null);

  const fetchData = useCallback(async (selectedRange: RoiRange) => {
    const [roiRes, subsRes] = await Promise.all([
      fetch(`/api/subscriptions/roi?range=${selectedRange}`, { cache: "no-store" }),
      fetch("/api/subscriptions", { cache: "no-store" }),
    ]);
    const nextReport = roiRes.ok ? ((await roiRes.json()) as RoiReport) : null;
    const subsJson = subsRes.ok
      ? ((await subsRes.json()) as {
          subscriptions?: SubscriptionRecord[];
          drafts?: SubscriptionDraft[];
        })
      : null;
    return {
      nextReport,
      nextSubs: subsJson?.subscriptions ?? null,
      nextDrafts: subsJson?.drafts ?? null,
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const { nextReport, nextSubs, nextDrafts } = await fetchData(range);
      if (nextReport) setReport(nextReport);
      if (nextSubs) setSubs(nextSubs);
      if (nextDrafts) setDrafts(nextDrafts);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load ROI data");
    } finally {
      setLoading(false);
    }
  }, [fetchData, range]);

  useEffect(() => {
    let active = true;
    fetchData(range)
      .then(({ nextReport, nextSubs, nextDrafts }) => {
        if (!active) return;
        if (nextReport) setReport(nextReport);
        if (nextSubs) setSubs(nextSubs);
        if (nextDrafts) setDrafts(nextDrafts);
      })
      .catch((err) => {
        if (active) {
          toast.error(err instanceof Error ? err.message : "Failed to load ROI data");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchData, range]);

  const privacyMode = globalPrivacy || (report?.privacyMode ?? false);

  const filteredItems = useMemo(() => {
    const items = report?.items ?? [];
    const q = search.trim().toLowerCase();
    const list = q
      ? items.filter(
          (i) =>
            i.provider.toLowerCase().includes(q) ||
            i.accountLabel.toLowerCase().includes(q) ||
            i.planName.toLowerCase().includes(q),
        )
      : [...items];

    list.sort((a, b) => {
      if (sortBy === "spend") return b.realSpendUsd - a.realSpendUsd;
      if (sortBy === "api")
        return b.estimatedApiEquivalentUsd - a.estimatedApiEquivalentUsd;
      return b.theoreticalApiDeltaUsd - a.theoreticalApiDeltaUsd;
    });
    return list;
  }, [report, search, sortBy]);

  const chartData = useMemo(() => {
    return (report?.items ?? []).map((item) => ({
      name: `${item.provider}:${item.accountLabel.slice(0, 14)}`,
      realSpend: privacyMode ? 0 : item.realSpendUsd,
      apiEquivalent: privacyMode ? 0 : item.estimatedApiEquivalentUsd,
    }));
  }, [report, privacyMode]);

  function openDraftModal(d: SubscriptionDraft) {
    setForm({
      ...EMPTY_FORM,
      provider: d.provider,
      accountId: d.accountId,
      accountLabel: d.accountLabel,
      planName: d.detectedPlan,
      pricePaid: d.suggestedPrice !== undefined ? String(d.suggestedPrice) : "",
      currency: d.suggestedCurrency ?? "USD",
      billingCycle: d.suggestedCycle ?? "monthly",
      renewsAt: (d.detectedRenewsAt ?? "").slice(0, 10),
      sharedPoolGroup: d.sharedPoolGroupHint ?? "",
    });
    setSubDialogOpen(true);
  }

  async function confirmDraftDirect(d: SubscriptionDraft) {
    if (d.suggestedPrice === undefined) {
      openDraftModal(d);
      return;
    }
    setSaving(true);
    try {
      const res = await fetchWithPasskeyRetry("/api/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: d.provider,
          accountId: d.accountId,
          accountLabel: d.accountLabel,
          planName: d.detectedPlan,
          billingCycle: d.suggestedCycle ?? "monthly",
          pricePaid: d.suggestedPrice,
          currency: d.suggestedCurrency ?? "USD",
          activatedAt: d.detectedActivatedAt,
          renewsAt: d.detectedRenewsAt,
          sharedPoolGroup: d.sharedPoolGroupHint || undefined,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Save failed (${res.status})`);
      }
      toast.success(`Confirmed ${d.provider} · ${d.detectedPlan}`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to confirm");
    } finally {
      setSaving(false);
    }
  }

  async function confirmAllDrafts() {
    const ready = drafts.filter((d) => d.suggestedPrice !== undefined);
    if (ready.length === 0) return;
    setSaving(true);
    try {
      for (const d of ready) {
        const res = await fetchWithPasskeyRetry("/api/subscriptions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: d.provider,
            accountId: d.accountId,
            accountLabel: d.accountLabel,
            planName: d.detectedPlan,
            billingCycle: d.suggestedCycle ?? "monthly",
            pricePaid: d.suggestedPrice,
            currency: d.suggestedCurrency ?? "USD",
            activatedAt: d.detectedActivatedAt,
            renewsAt: d.detectedRenewsAt,
            sharedPoolGroup: d.sharedPoolGroupHint || undefined,
          }),
        });
        if (!res.ok) {
          throw new Error(`Failed to confirm ${d.provider}`);
        }
      }
      toast.success(`Confirmed ${ready.length} subscriptions`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to confirm all");
    } finally {
      setSaving(false);
    }
  }

  function openNewModal() {
    setForm(EMPTY_FORM);
    setSubDialogOpen(true);
  }

  function openEditModal(item: SubscriptionRoiItem) {
    const existing = subs.find((s) => s.id === item.id);
    setForm({
      id: item.id,
      provider: item.provider,
      accountId: existing?.accountId ?? item.accountId,
      accountLabel: existing?.accountLabel ?? item.accountLabel,
      planName: existing?.planName ?? item.planName,
      billingCycle: item.billingCycle,
      pricePaid: String(existing?.pricePaid ?? item.pricePaid ?? item.realSpendUsd),
      listPrice:
        existing?.listPrice !== undefined
          ? String(existing.listPrice)
          : item.listPrice !== undefined
            ? String(item.listPrice)
            : "",
      renewalPrice:
        existing?.renewalPrice !== undefined
          ? String(existing.renewalPrice)
          : item.renewalPrice !== undefined
            ? String(item.renewalPrice)
            : "",
      currency: item.currency,
      taxVatPercent: String(existing?.taxVatPercent ?? 0),
      discountPercent: String(existing?.discountPercent ?? 0),
      renewsAt: (existing?.renewsAt ?? "").slice(0, 10),
      sharedPoolGroup: existing?.sharedPoolGroup ?? "",
      isTrial: item.isTrial,
      trialEndsAt: (existing?.trialEndsAt ?? "").slice(0, 10),
    });
    setSubDialogOpen(true);
  }

  async function handleSaveSubscription(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        id: form.id,
        provider: form.provider,
        accountId: form.accountId,
        accountLabel: form.accountLabel,
        planName: form.planName,
        billingCycle: form.billingCycle,
        pricePaid: Number(form.pricePaid),
        listPrice: form.listPrice.trim() ? Number(form.listPrice) : undefined,
        renewalPrice: form.renewalPrice.trim()
          ? Number(form.renewalPrice)
          : undefined,
        currency: form.currency,
        taxVatPercent: Number(form.taxVatPercent || 0),
        discountPercent: Number(form.discountPercent || 0),
        renewsAt: form.renewsAt ? `${form.renewsAt}T00:00:00.000Z` : undefined,
        sharedPoolGroup: form.sharedPoolGroup || undefined,
        isTrial: form.isTrial,
        trialEndsAt: form.trialEndsAt
          ? `${form.trialEndsAt}T00:00:00.000Z`
          : undefined,
      };
      const url = form.id
        ? `/api/subscriptions/${encodeURIComponent(form.id)}`
        : "/api/subscriptions";
      const method = form.id ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Save failed (${res.status})`);
      }
      toast.success(form.id ? "Subscription updated" : "Subscription added");
      setSubDialogOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteSubscription(id: string) {
    try {
      const res = await fetch(`/api/subscriptions/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Delete failed (${res.status})`);
      }
      toast.success("Subscription deleted");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete");
    }
  }

  async function handleLogPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!paymentDialogSub) return;
    setSaving(true);
    try {
      const res = await fetch(
        `/api/subscriptions/${encodeURIComponent(paymentDialogSub.id)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            paidAt: `${paymentDate}T00:00:00.000Z`,
            amount: Number(paymentAmount),
            currency: paymentDialogSub.currency,
          }),
        },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Payment failed (${res.status})`);
      }
      toast.success("Payment recorded");
      setPaymentDialogSub(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to log payment");
    } finally {
      setSaving(false);
    }
  }

  async function handleRefreshCatalog() {
    setRefreshingCatalog(true);
    try {
      const res = await fetch("/api/pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refresh" }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Refresh failed (${res.status})`);
      }
      toast.success("Pricing catalog refreshed");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to refresh catalog");
    } finally {
      setRefreshingCatalog(false);
    }
  }

  async function handleSaveOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!overrideModel) return;
    setSaving(true);
    try {
      const res = await fetch("/api/pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "override",
          modelKey: overrideModel,
          inputPerMillionUsd: overrideFree ? 0 : Number(overrideIn),
          outputPerMillionUsd: overrideFree ? 0 : Number(overrideOut),
          isFree: overrideFree,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Override failed (${res.status})`);
      }
      toast.success(`Saved rate override for ${overrideModel}`);
      setOverrideModel(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save override");
    } finally {
      setSaving(false);
    }
  }

  const summary = report?.summary;

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-6">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight">
            Subscriptions &amp; Costs
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {privacyMode && (
              <Badge variant="warning-light" className="gap-1">
                <EyeOff className="size-3.5" /> Privacy Mode
              </Badge>
            )}
            <div className="flex flex-wrap rounded-lg border bg-muted/40 p-0.5">
              {(["EUR", "USD"] as const).map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setDisplayCurrency(cur)}
                  className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                    displayCurrency === cur
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {cur}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap rounded-lg border bg-muted/40 p-0.5">
              {RANGES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => setRange(r.value)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    range === r.value
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <a
              href={`/api/subscriptions/roi?range=${range}&format=csv`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium hover:bg-muted"
            >
              <Download className="size-3.5" /> CSV
            </a>
            <a
              href={`/api/subscriptions/roi?range=${range}&format=json`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium hover:bg-muted"
            >
              <Download className="size-3.5" /> JSON
            </a>
              <Button
                size="sm"
                variant="outline"
                onClick={handleRefreshCatalog}
                disabled={refreshingCatalog}
              >
                <RefreshCw
                  className={`mr-1.5 size-3.5 ${refreshingCatalog ? "animate-spin" : ""}`}
                />
                Catalog ({report?.catalogStatus?.totalEntries ?? 0})
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setReceiptDraft(null);
                  setReceiptError(null);
                  setReceiptDialogOpen(true);
                }}
              >
                <Receipt className="mr-1.5 size-3.5" /> Import Receipt
              </Button>
              <Button size="sm" onClick={openNewModal}>
                <Plus className="mr-1.5 size-4" /> Add Subscription
              </Button>
          </div>
        </div>

        {/* 4-KPI Strip */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Frame>
            <FramePanel className="p-3.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Real Spend ({range})</span>
                <CreditCard className="size-3.5" />
              </div>
              <div className="mt-1.5 text-xl font-semibold tabular-nums">
                {loading || !summary
                  ? "—"
                  : summary.activeSubscriptions === 0
                    ? "Not configured"
                    : formatMoney(summary.realSpendUsd, displayCurrency, privacyMode)}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {summary
                  ? `${summary.activeSubscriptions} confirmed · ${drafts.length} pending`
                  : ""}
              </div>
            </FramePanel>
          </Frame>

          <Frame>
            <FramePanel className="p-3.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Est. API Equivalent</span>
                <TrendingUp className="size-3.5" />
              </div>
              <div className="mt-1.5 text-xl font-semibold tabular-nums">
                {loading || !summary
                  ? "—"
                  : formatMoney(
                      summary.estimatedApiEquivalentUsd,
                      displayCurrency,
                      privacyMode,
                    )}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {summary?.pricingCoveragePct ?? 0}% priced
              </div>
            </FramePanel>
          </Frame>

          <Frame>
            <FramePanel className="p-3.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Net Value Delta</span>
                <Receipt className="size-3.5" />
              </div>
              {loading || !summary ? (
                <div className="mt-1.5 text-xl font-semibold tabular-nums">—</div>
              ) : summary.activeSubscriptions === 0 ? (
                <div className="mt-1.5 text-sm font-medium text-muted-foreground">
                  —
                </div>
              ) : (
                <div
                  className={`mt-1.5 text-xl font-semibold tabular-nums ${
                    summary.theoreticalApiDeltaUsd >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {summary.theoreticalApiDeltaUsd >= 0 ? "+" : ""}
                  {formatMoney(
                    summary.theoreticalApiDeltaUsd,
                    displayCurrency,
                    privacyMode,
                  )}
                </div>
              )}
              <div className="mt-1 text-xs text-muted-foreground">
                API value minus spend
              </div>
            </FramePanel>
          </Frame>

          <Frame>
            <FramePanel className="p-3.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Next Renewal</span>
                <CalendarClock className="size-3.5" />
              </div>
              <div className="mt-1.5 text-xl font-semibold tabular-nums">
                {loading
                  ? "—"
                  : summary?.nextRenewal
                    ? `${summary.nextRenewal.daysRemaining}d`
                    : "None"}
              </div>
              <div className="mt-1 truncate text-xs text-muted-foreground">
                {summary?.nextRenewal
                  ? `${summary.nextRenewal.planName} (${maskText(summary.nextRenewal.accountLabel, privacyMode)})`
                  : "No renewal set"}
              </div>
            </FramePanel>
          </Frame>
        </div>

        {/* Detected Subscriptions (Drafts from Overview) */}
        {drafts.length > 0 && (
          <Frame>
            <FrameHeader className="flex flex-row flex-wrap items-center justify-between gap-2 py-3">
              <FrameTitle>
                Detected Subscriptions ({drafts.length})
              </FrameTitle>
              {drafts.filter((d) => d.suggestedPrice !== undefined).length >= 2 && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void confirmAllDrafts()}
                >
                  Confirm all
                </Button>
              )}
            </FrameHeader>
            <FramePanel className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3">
              {drafts.map((d) => {
                const curSym =
                  d.suggestedCurrency === "EUR"
                    ? "€"
                    : d.suggestedCurrency === "GBP"
                      ? "£"
                      : "$";
                const priceTag =
                  d.suggestedPrice !== undefined
                    ? privacyMode
                      ? `${curSym}•••/mo`
                      : `${curSym}${d.suggestedPrice}/mo`
                    : null;
                return (
                  <div
                    key={`${d.provider}:${d.accountId}`}
                    className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium capitalize">
                        {d.provider} · {d.detectedPlan}
                      </div>
                      <div className="truncate text-muted-foreground">
                        {maskText(d.accountLabel, privacyMode)}
                        {d.detectedRenewsAt
                          ? ` · Renews ${d.detectedRenewsAt.slice(0, 10)}`
                          : ""}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={saving}
                        onClick={() => void confirmDraftDirect(d)}
                      >
                        {priceTag ? `Confirm ${priceTag}` : "Set price"}
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        title="Edit before confirming"
                        onClick={() => openDraftModal(d)}
                      >
                        <Pencil className="size-3" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </FramePanel>
          </Frame>
        )}

        {/* Charts (only rendered when confirmed subscriptions or renewals exist) */}
        {(chartData.length > 0 || (report?.renewalsCalendar?.length ?? 0) > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Frame>
            <FrameHeader>
              <FrameTitle>Spend vs. Estimated API Equivalent</FrameTitle>
            </FrameHeader>
            <FramePanel className="h-64 p-4">
              {privacyMode ? (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  Charts masked while Privacy Mode is active.
                </div>
              ) : chartData.length === 0 ? (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  Add a subscription to view spend comparison.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Bar
                      dataKey="realSpend"
                      name="Real Spend ($)"
                      fill="var(--color-chart-1, #2563eb)"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="apiEquivalent"
                      name="Est. API Eq ($)"
                      fill="var(--color-chart-2, #10b981)"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </FramePanel>
          </Frame>

          <Frame>
            <FrameHeader>
              <FrameTitle>Upcoming Renewals</FrameTitle>
            </FrameHeader>
            <FramePanel className="h-64 overflow-auto p-4">
              {report?.renewalsCalendar && report.renewalsCalendar.length > 0 ? (
                <div className="space-y-2">
                  {report.renewalsCalendar.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-medium">{item.planName}</span>{" "}
                        <span className="text-muted-foreground">
                          ({item.provider} · {maskText(item.accountLabel, privacyMode)})
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums text-muted-foreground">
                          {item.date.slice(0, 10)}
                        </span>
                        <Badge
                          variant={
                            item.daysRemaining <= 3
                              ? "destructive-light"
                              : item.daysRemaining <= 7
                                ? "warning-light"
                                : "outline"
                          }
                        >
                          {item.daysRemaining}d
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  No renewal or trial end dates configured yet.
                </div>
              )}
            </FramePanel>
          </Frame>
        </div>
        )}

        {/* Token Breakdown & Pricing Coverage Strip */}
        {report && (
          <Frame>
            <FrameHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <FrameTitle>
                  Token Usage &amp; Pricing Coverage ({range})
                </FrameTitle>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  variant={
                    report.summary.pricingCoveragePct >= 90
                      ? "success-light"
                      : "warning-light"
                  }
                >
                  Events: {report.summary.pricingCoveragePct}% priced
                </Badge>
                <Badge variant="info-light">
                  Tokens: {report.summary.tokenCoveragePct}% priced
                </Badge>
              </div>
            </FrameHeader>
            <FramePanel className="grid gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6">
              <div>
                <div className="text-xs text-muted-foreground">Total Tokens</div>
                <div className="text-base font-semibold tabular-nums">
                  {report.tokenTotals.total.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Uncached Input</div>
                <div className="text-base font-semibold tabular-nums">
                  {report.tokenTotals.input.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Cached Input</div>
                <div className="text-base font-semibold tabular-nums">
                  {report.tokenTotals.cachedInput.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Cache Write</div>
                <div className="text-base font-semibold tabular-nums">
                  {report.tokenTotals.cacheWrite.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Output</div>
                <div className="text-base font-semibold tabular-nums">
                  {report.tokenTotals.output.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Reasoning</div>
                <div className="text-base font-semibold tabular-nums">
                  {report.tokenTotals.reasoning.toLocaleString()}
                </div>
              </div>
            </FramePanel>
          </Frame>
        )}

        {/* Breakdown Tabs + Pricing Coverage Diagnostics */}
        {report && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Frame
              className={`min-w-0 ${
                report.unpricedModels.length > 0 ? "lg:col-span-2" : "lg:col-span-3"
              }`}
            >
              <FrameHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <FrameTitle>Cost &amp; Token Breakdown</FrameTitle>
            <div className="flex flex-wrap rounded-lg border bg-muted/40 p-0.5">
                  {(
                    [
                      ["byModel", "Model"],
                      ["byProvider", "Client"],
                      ["byAccount", "Account"],
                      ["byProject", "Project"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setBreakdownTab(key)}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                        breakdownTab === key
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </FrameHeader>
              <FramePanel className="max-h-72 overflow-auto p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead className="text-right">Events</TableHead>
                      <TableHead className="text-right">Tokens</TableHead>
                      <TableHead className="text-right">Est. API Eq.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(report.breakdowns[breakdownTab] ?? []).slice(0, 15).map((row) => (
                      <TableRow key={row.key}>
                        <TableCell className="max-w-xs truncate font-mono text-xs">
                          {privacyMode && (breakdownTab === "byAccount" || breakdownTab === "byProject")
                            ? maskText(row.label, true, "Masked")
                            : row.label}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs">
                          {row.events.toLocaleString()}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs">
                          {row.tokens.toLocaleString()}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs">
                          {formatMoney(row.estimatedApiUsd, displayCurrency, privacyMode)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </FramePanel>
            </Frame>

            {report.unpricedModels.length > 0 && (
              <Frame className="min-w-0">
                <FrameHeader>
                  <FrameTitle className="flex items-center gap-1.5">
                    <AlertTriangle className="size-4 text-amber-500" />
                    Unpriced Models ({report.summary.unpricedEventCount} events)
                  </FrameTitle>
                </FrameHeader>
                <FramePanel className="max-h-72 overflow-auto p-3">
                  <div className="space-y-2">
                    {report.unpricedModels.map((u) => (
                      <div
                        key={`${u.provider}:${u.model}`}
                        className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono font-medium">
                            {u.model}
                          </div>
                          <div className="text-muted-foreground">
                            {u.provider} · {u.events} events · {u.tokens.toLocaleString()} tok
                          </div>
                        </div>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            setOverrideModel(u.model);
                            setOverrideFree(false);
                          }}
                        >
                          Override
                        </Button>
                      </div>
                    ))}
                  </div>
                </FramePanel>
              </Frame>
            )}
          </div>
        )}

        {/* Subscriptions Table */}
        <Frame>
          <FrameHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <FrameTitle>Tracked Subscriptions &amp; Value Ranking</FrameTitle>
            <div className="flex items-center gap-2">
              <Input
                placeholder="Filter provider, account, plan..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 w-56 text-xs"
              />
              <select
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as "spend" | "api" | "delta")
                }
                className="h-8 rounded-md border bg-background px-2 text-xs"
              >
                <option value="delta">Sort: Theoretical Delta</option>
                <option value="api">Sort: API Equivalent</option>
                <option value="spend">Sort: Real Spend</option>
              </select>
            </div>
          </FrameHeader>
          <FramePanel className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Provider / Account</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead>Coverage</TableHead>
                  <TableHead className="text-right">Real Spend</TableHead>
                  <TableHead className="text-right">Est. API Eq.</TableHead>
                  <TableHead className="text-right">Theoretical Delta</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      No subscriptions tracked yet. Click &ldquo;Add
                      Subscription&rdquo; to start tracking costs and ROI.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredItems.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="font-medium capitalize">
                          {item.provider}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {maskText(item.accountLabel, privacyMode)}
                          {item.sharedPoolGroup
                            ? ` · Pool: ${item.sharedPoolGroup}${
                                item.poolCountedInTotal ? "" : " (linked)"
                              }`
                            : ""}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm">{item.planName}</div>
                        <div className="text-xs text-muted-foreground">
                          {item.billingCycle}
                          {item.renewsAt
                            ? ` · Renews ${item.renewsAt.slice(0, 10)}`
                            : ""}
                        </div>
                      </TableCell>
                      <TableCell>{coverageBadge(item.dataCoverage)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div>
                          {formatMoney(item.realSpendUsd, displayCurrency, privacyMode)}
                        </div>
                        {!privacyMode && (item.listPrice !== undefined || item.renewalPrice !== undefined) ? (
                          <div className="text-[11px] text-muted-foreground">
                            {item.listPrice !== undefined ? `List ${item.listPrice.toFixed(2)}` : ""}
                            {item.listPrice !== undefined && item.renewalPrice !== undefined ? " · " : ""}
                            {item.renewalPrice !== undefined ? `Renew ${item.renewalPrice.toFixed(2)}` : ""}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.attributionMode === "provider_pooled"
                          ? "Provider-pooled"
                          : item.dataCoverage === "quota_only"
                            ? "N/A (% only)"
                            : formatMoney(
                                item.estimatedApiEquivalentUsd,
                                displayCurrency,
                                privacyMode,
                              )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.dataCoverage === "quota_only" || item.attributionMode === "provider_pooled"
                          ? "—"
                          : formatMoney(
                              item.theoreticalApiDeltaUsd,
                              displayCurrency,
                              privacyMode,
                            )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="Log payment"
                            onClick={() => {
                              setPaymentDialogSub(item);
                              setPaymentAmount(String(item.realSpendUsd || 20));
                              setPaymentDate(new Date().toISOString().slice(0, 10));
                            }}
                          >
                            <Receipt className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="Edit subscription"
                            onClick={() => openEditModal(item)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="Delete subscription"
                            onClick={() => handleDeleteSubscription(item.id)}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </FramePanel>
        </Frame>

        {/* Add / Edit Subscription Dialog */}
        <Dialog open={subDialogOpen} onOpenChange={setSubDialogOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {form.id ? "Edit Subscription" : "Add Subscription"}
              </DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSaveSubscription} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Provider</Label>
                  <select
                    value={form.provider}
                    disabled={Boolean(form.id)}
                    onChange={(e) =>
                      setForm({ ...form, provider: e.target.value as ProviderId })
                    }
                    className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    {PROVIDER_IDS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label className="text-xs">Account ID</Label>
                  <Input
                    required
                    value={form.accountId}
                    onChange={(e) =>
                      setForm({ ...form, accountId: e.target.value })
                    }
                    className="mt-1"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Account Label</Label>
                  <Input
                    required
                    placeholder="Personal / Work"
                    value={form.accountLabel}
                    onChange={(e) =>
                      setForm({ ...form, accountLabel: e.target.value })
                    }
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Plan Name</Label>
                  <Input
                    required
                    placeholder="Pro / Max / X Premium+"
                    value={form.planName}
                    onChange={(e) =>
                      setForm({ ...form, planName: e.target.value })
                    }
                    className="mt-1"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs">Billing Cycle</Label>
                  <select
                    value={form.billingCycle}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        billingCycle: e.target.value as BillingCycle,
                      })
                    }
                    className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                    <option value="one_time">One-time</option>
                    <option value="trial">Trial</option>
                  </select>
                </div>
                <div>
                  <Label className="text-xs">Price Paid</Label>
                  <Input
                    required
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.pricePaid}
                    onChange={(e) =>
                      setForm({ ...form, pricePaid: e.target.value })
                    }
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Currency</Label>
                  <select
                    value={form.currency}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        currency: e.target.value as SubscriptionCurrency,
                      })
                    }
                    className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                    <option value="GBP">GBP</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Renews At</Label>
                  <Input
                    type="date"
                    value={form.renewsAt}
                    onChange={(e) =>
                      setForm({ ...form, renewsAt: e.target.value })
                    }
                    className="mt-1"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={form.isTrial}
                      onChange={(e) =>
                        setForm({ ...form, isTrial: e.target.checked })
                      }
                    />
                    Trial plan
                  </label>
                </div>
              </div>
              <details className="rounded-md border p-2.5 text-xs">
                <summary className="cursor-pointer font-medium text-muted-foreground">
                  More options (VAT, discount, list/renewal price, shared pool)
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs">List Price (optional)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="e.g. 20.00"
                        value={form.listPrice}
                        onChange={(e) =>
                          setForm({ ...form, listPrice: e.target.value })
                        }
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Renewal Price (optional)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="e.g. 23.00"
                        value={form.renewalPrice}
                        onChange={(e) =>
                          setForm({ ...form, renewalPrice: e.target.value })
                        }
                        className="mt-1"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs">VAT %</Label>
                      <Input
                        type="number"
                        step="0.1"
                        min="0"
                        value={form.taxVatPercent}
                        onChange={(e) =>
                          setForm({ ...form, taxVatPercent: e.target.value })
                        }
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Discount %</Label>
                      <Input
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        value={form.discountPercent}
                        onChange={(e) =>
                          setForm({ ...form, discountPercent: e.target.value })
                        }
                        className="mt-1"
                      />
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs">
                      Shared Pool Group (optional)
                    </Label>
                    <Input
                      placeholder="Avoid double-counting linked accounts"
                      value={form.sharedPoolGroup}
                      onChange={(e) =>
                        setForm({ ...form, sharedPoolGroup: e.target.value })
                      }
                      className="mt-1"
                    />
                  </div>
                </div>
              </details>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSubDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Save Subscription"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Log Payment Dialog */}
        <Dialog
          open={Boolean(paymentDialogSub)}
          onOpenChange={(open) => !open && setPaymentDialogSub(null)}
        >
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Log Payment</DialogTitle>
              <DialogDescription>
                Record an actual charge for {paymentDialogSub?.planName}.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleLogPayment} className="space-y-3">
              <div>
                <Label className="text-xs">Amount ({paymentDialogSub?.currency})</Label>
                <Input
                  required
                  type="number"
                  step="0.01"
                  min="0"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                  className="mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Paid Date</Label>
                <Input
                  required
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="mt-1"
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPaymentDialogSub(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  Record Payment
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Provider-Level Aggregated Usage (for pooled providers like Antigravity) */}
        {report && report.providerAggregates && report.providerAggregates.length > 0 && (
          <Frame>
            <FrameHeader>
              <FrameTitle>Provider-Level Token &amp; Value Aggregation</FrameTitle>
            </FrameHeader>
            <FramePanel className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Provider</TableHead>
                    <TableHead className="text-right">Events</TableHead>
                    <TableHead className="text-right">Tokens</TableHead>
                    <TableHead className="text-right">Est. API Eq.</TableHead>
                    <TableHead>Attribution</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.providerAggregates.map((agg) => (
                    <TableRow key={agg.provider}>
                      <TableCell className="font-medium capitalize">
                        {agg.provider}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {agg.events.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {agg.tokens.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {formatMoney(agg.estimatedApiUsd, displayCurrency, privacyMode)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {agg.attributionNote}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </FramePanel>
          </Frame>
        )}

        {/* User Pricing Override Dialog */}
        <Dialog
          open={Boolean(overrideModel)}
          onOpenChange={(open) => !open && setOverrideModel(null)}
        >
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Set User Rate Override</DialogTitle>
              <DialogDescription>
                Custom rate for <span className="font-mono">{overrideModel}</span> (USD per 1M tokens).
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSaveOverride} className="space-y-3">
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={overrideFree}
                  onChange={(e) => setOverrideFree(e.target.checked)}
                />
                Free model ($0.00 / 1M tokens)
              </label>
              {!overrideFree && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs">Input ($/1M)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={overrideIn}
                      onChange={(e) => setOverrideIn(e.target.value)}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Output ($/1M)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={overrideOut}
                      onChange={(e) => setOverrideOut(e.target.value)}
                      className="mt-1"
                    />
                  </div>
                </div>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setOverrideModel(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  Save Override
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Local Receipt Import Dialog (.pdf, .eml, .txt) */}
        <Dialog open={receiptDialogOpen} onOpenChange={setReceiptDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Import Local Receipt (PDF / EML / TXT)</DialogTitle>
              <DialogDescription>
                Parsed locally on your machine with zero network, email, or bank access. You must review and confirm before saving.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div>
                <Label className="text-xs">Select exported receipt file</Label>
                <Input
                  type="file"
                  accept=".pdf,.eml,.txt"
                  disabled={receiptParsing}
                  className="mt-1"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setReceiptParsing(true);
                    setReceiptError(null);
                    try {
                      const fd = new FormData();
                      fd.append("file", file);
                      const res = await fetch("/api/subscriptions/import-receipt", {
                        method: "POST",
                        body: fd,
                      });
                      const data = (await res.json()) as {
                        draft?: typeof receiptDraft;
                        error?: string;
                      };
                      if (!res.ok || !data.draft) {
                        setReceiptError(data.error ?? "Failed to parse receipt");
                        return;
                      }
                      setReceiptDraft(data.draft);
                    } catch (err) {
                      setReceiptError(
                        err instanceof Error ? err.message : "Parse failed",
                      );
                    } finally {
                      setReceiptParsing(false);
                    }
                  }}
                />
              </div>
              {receiptError ? (
                <p className="text-xs text-destructive">{receiptError}</p>
              ) : null}
              {receiptDraft ? (
                <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">
                      Detected: {receiptDraft.provider ?? "Unknown provider"} ·{" "}
                      {receiptDraft.planName ?? "Plan"}
                    </span>
                    <Badge variant="outline" size="xs">
                      {receiptDraft.confidence} confidence
                    </Badge>
                  </div>
                  <div>
                    Amount:{" "}
                    <strong>
                      {receiptDraft.pricePaid !== undefined
                        ? `${receiptDraft.pricePaid} ${receiptDraft.currency}`
                        : "Not detected"}
                    </strong>
                    {receiptDraft.taxVatPercent !== undefined
                      ? ` (VAT ${receiptDraft.taxVatPercent}%)`
                      : ""}
                    {" · "}Cycle: {receiptDraft.billingCycle}
                  </div>
                  {receiptDraft.notes.length > 0 ? (
                    <div className="text-amber-600 dark:text-amber-400">
                      {receiptDraft.notes.join(" ")}
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    className="w-full"
                    onClick={() => {
                      setForm({
                        ...EMPTY_FORM,
                        provider: receiptDraft.provider ?? "codex",
                        planName: receiptDraft.planName ?? "",
                        pricePaid:
                          receiptDraft.pricePaid !== undefined
                            ? String(receiptDraft.pricePaid)
                            : "",
                        currency: receiptDraft.currency,
                        taxVatPercent:
                          receiptDraft.taxVatPercent !== undefined
                            ? String(receiptDraft.taxVatPercent)
                            : "0",
                        billingCycle: receiptDraft.billingCycle,
                        isTrial: receiptDraft.isTrial,
                      });
                      setReceiptDialogOpen(false);
                      setSubDialogOpen(true);
                    }}
                  >
                    Review &amp; Confirm in Subscription Form
                  </Button>
                </div>
              ) : null}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
