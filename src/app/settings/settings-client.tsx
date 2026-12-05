"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Download,
  Fingerprint,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { usePrivacy } from "@/components/privacy-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  authenticateTouchIdPasskey,
  fetchPasskeyStatus,
  fetchWithPasskeyRetry,
  registerTouchIdPasskey,
  type PasskeyStatusClient,
} from "@/lib/auth/passkey-client";
import type { TokenScopeSettings } from "@/lib/settings/store";

const RETENTION_OPTIONS = [
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 365, label: "1 year" },
] as const;

export function SettingsClient() {
  const { privacyMode, setPrivacyModeLocal } = usePrivacy();
  const [status, setStatus] = useState<PasskeyStatusClient | null>(null);
  const [appSettings, setAppSettings] = useState<TokenScopeSettings | null>(
    null,
  );
  const [webhookLabel, setWebhookLabel] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [label, setLabel] = useState("MacBook Touch ID");
  const [busy, setBusy] = useState(false);
  const [browserAlerts, setBrowserAlerts] = useState(false);

  const load = useCallback(async () => {
    try {
      const [pk, sRes] = await Promise.all([
        fetchPasskeyStatus(),
        fetch("/api/settings", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      setStatus(pk);
      if (sRes?.settings) {
        const next = sRes.settings as TokenScopeSettings;
        setAppSettings(next);
        setPrivacyModeLocal(Boolean(next.privacyMode));
      }
    } catch {
      // Ignore transient errors.
    }
  }, [setPrivacyModeLocal]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
      if (typeof window !== "undefined") {
        setBrowserAlerts(
          window.localStorage.getItem("tokenscope_browser_alerts") === "1",
        );
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const handleRegister = async () => {
    setBusy(true);
    try {
      await registerTouchIdPasskey(label.trim() || "Mac Touch ID");
      toast.success("Touch ID passkey registered");
      await load();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Passkey registration failed",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    setBusy(true);
    try {
      await authenticateTouchIdPasskey();
      toast.success("Touch ID unlocked");
      await load();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Touch ID verification failed",
      );
    } finally {
      setBusy(false);
    }
  };

  const saveAppSettings = async (
    patch: Record<string, unknown>,
    successMsg: string,
  ) => {
    setBusy(true);
    try {
      const res = await fetchWithPasskeyRetry("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as {
        settings?: TokenScopeSettings;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        throw new Error(data.error ?? "Failed to save settings");
      }
      setAppSettings(data.settings);
      if (typeof patch.privacyMode === "boolean") {
        setPrivacyModeLocal(patch.privacyMode);
      }
      toast.success(successMsg);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to save settings",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddWebhook = async () => {
    if (!appSettings || !webhookLabel.trim() || !webhookUrl.trim()) return;
    const id = crypto.randomUUID();
    const nextWebhooks = [
      ...appSettings.webhooks,
      {
        id,
        label: webhookLabel.trim(),
        url: webhookUrl.trim(),
        enabled: true,
        events: [
          "quota.threshold",
          "quota.depleted",
          "quota.recovered",
          "provider.outage",
        ],
        hasSecret: Boolean(webhookSecret.trim()),
      },
    ];
    await saveAppSettings(
      {
        webhooks: nextWebhooks,
        ...(webhookSecret.trim()
          ? { webhookSecret: { id, secret: webhookSecret.trim() } }
          : {}),
      },
      "Webhook added",
    );
    setWebhookLabel("");
    setWebhookUrl("");
    setWebhookSecret("");
  };

  const handleImportFile = async (file: File) => {
    setBusy(true);
    try {
      const text = await file.text();
      const res = await fetchWithPasskeyRetry("/api/settings/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: text,
      });
      const data = (await res.json()) as {
        settings?: TokenScopeSettings;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        throw new Error(data.error ?? "Invalid settings file");
      }
      setAppSettings(data.settings);
      setPrivacyModeLocal(Boolean(data.settings.privacyMode));
      toast.success("Settings imported");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetchWithPasskeyRetry(
        `/api/auth/passkey/${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Delete failed");
      toast.success("Passkey removed");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  const handleAlertsToggle = async (checked: boolean) => {
    if (checked && "Notification" in window) {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error("Browser notification permission denied");
        setBrowserAlerts(false);
        window.localStorage.setItem("tokenscope_browser_alerts", "0");
        return;
      }
    }
    setBrowserAlerts(checked);
    window.localStorage.setItem(
      "tokenscope_browser_alerts",
      checked ? "1" : "0",
    );
    toast.success(
      checked ? "Desktop notifications enabled" : "Desktop notifications disabled",
    );
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          Settings &amp; Security
        </h1>

        {status && !status.hostSupported ? (
          <Alert variant="warning">
            <Fingerprint className="size-4" aria-hidden="true" />
            <AlertTitle>Open on localhost for Touch ID</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>Touch ID requires <code>localhost</code>.</span>
              <Button
                variant="outline"
                size="sm"
                render={<a href="http://localhost:4000/settings" />}
              >
                Open localhost:4000/settings
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {/* General */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">General</CardTitle>
          </CardHeader>
          <CardContent className="divide-y text-sm">
            <div className="flex items-center justify-between gap-4 pb-3">
              <div>
                <Label htmlFor="privacy-mode" className="text-sm font-medium">
                  Privacy Mode
                </Label>
                <p className="text-xs text-muted-foreground">
                  Hide personal labels, emails, and costs
                </p>
              </div>
              <Switch
                id="privacy-mode"
                checked={privacyMode}
                disabled={busy || !appSettings}
                onCheckedChange={(v) =>
                  void saveAppSettings(
                    { privacyMode: v },
                    v ? "Privacy Mode enabled" : "Privacy Mode disabled",
                  )
                }
              />
            </div>

            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <Label htmlFor="browser-alerts" className="text-sm font-medium">
                  Desktop Notifications
                </Label>
                <p className="text-xs text-muted-foreground">
                  Alert at 90% quota
                </p>
              </div>
              <Switch
                id="browser-alerts"
                checked={browserAlerts}
                onCheckedChange={(v) => void handleAlertsToggle(v)}
              />
            </div>

            <div className="flex items-center justify-between gap-4 pt-3">
              <Label htmlFor="retention-days" className="text-sm font-medium">
                History Retention
              </Label>
              <select
                id="retention-days"
                value={appSettings?.historyRetentionDays ?? 30}
                disabled={busy || !appSettings}
                onChange={(e) => {
                  const days = Number(e.target.value) || 30;
                  void saveAppSettings(
                    { historyRetentionDays: days },
                    "Retention updated",
                  );
                }}
                className="h-8 rounded-md border bg-background px-2.5 text-xs"
              >
                {RETENTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </CardContent>
        </Card>

        {/* Security */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4" aria-hidden="true" />
              Security
            </CardTitle>
            {status?.enabled ? (
              <Badge
                variant={status.verified ? "success-light" : "warning-light"}
                size="sm"
              >
                {status.verified ? "Unlocked" : "Locked"}
              </Badge>
            ) : (
              <Badge variant="outline" size="sm">
                Touch ID Off
              </Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex items-center justify-between border-b pb-3">
              <span className="text-muted-foreground">Vault Encryption</span>
              <Badge variant="success-light" size="sm">
                {status?.masterKeyBackend === "keychain"
                  ? "macOS Keychain"
                  : status?.masterKeyBackend === "env"
                    ? "Env Key"
                    : "Local Key File"}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="passkey-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Device label"
                className="h-8 flex-1 min-w-44 text-xs"
              />
              <Button
                type="button"
                size="sm"
                disabled={busy || !status?.hostSupported}
                onClick={() => void handleRegister()}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Add Touch ID
              </Button>
              {status?.enabled && !status.verified ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || !status.hostSupported}
                  onClick={() => void handleVerify()}
                >
                  <Fingerprint className="size-3.5" aria-hidden="true" />
                  Unlock
                </Button>
              ) : null}
            </div>

            {status?.credentials && status.credentials.length > 0 ? (
              <div className="divide-y rounded-lg border">
                {status.credentials.map((cred) => (
                  <div
                    key={cred.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-medium">{cred.label}</div>
                      <div className="text-muted-foreground">
                        Added {new Date(cred.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove ${cred.label}`}
                      disabled={busy}
                      onClick={() => void handleDelete(cred.id)}
                    >
                      <Trash2
                        className="size-3.5 text-destructive"
                        aria-hidden="true"
                      />
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* Webhooks */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Webhooks</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <Input
                placeholder="Label"
                value={webhookLabel}
                onChange={(e) => setWebhookLabel(e.target.value)}
                className="h-8 text-xs"
              />
              <Input
                placeholder="https://..."
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                className="h-8 text-xs"
              />
              <div className="flex gap-2">
                <Input
                  type="password"
                  placeholder="Secret (optional)"
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  className="h-8 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || !webhookLabel.trim() || !webhookUrl.trim()}
                  onClick={() => void handleAddWebhook()}
                >
                  Add
                </Button>
              </div>
            </div>

            {appSettings?.webhooks && appSettings.webhooks.length > 0 ? (
              <div className="divide-y rounded-lg border">
                {appSettings.webhooks.map((wh) => (
                  <div
                    key={wh.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium">{wh.label}</div>
                      <div className="truncate text-muted-foreground">
                        {privacyMode ? "https://•••" : wh.url}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={busy}
                      aria-label={`Remove ${wh.label}`}
                      onClick={() =>
                        void saveAppSettings(
                          {
                            webhooks: appSettings.webhooks.filter(
                              (w) => w.id !== wh.id,
                            ),
                          },
                          "Webhook removed",
                        )
                      }
                    >
                      <Trash2 className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* Backup */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Backup</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={
                <a
                  href="/api/settings/export"
                  download="tokdock-settings.json"
                />
              }
            >
              <Download className="size-3.5" aria-hidden="true" />
              Export JSON
            </Button>
            <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs font-medium hover:bg-muted">
              <Upload className="size-3.5" aria-hidden="true" />
              Import JSON
              <input
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportFile(f);
                }}
              />
            </label>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
