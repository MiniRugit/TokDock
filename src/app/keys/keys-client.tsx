"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound, Loader2, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { ConnectAccountDialog } from "@/components/connect-account-dialog";
import { KeysDataGrid } from "@/components/keys/keys-data-grid";
import { usePrivacy } from "@/components/privacy-provider";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { fetchWithPasskeyRetry } from "@/lib/auth/passkey-client";
import type { DetectedCredentialItem } from "@/lib/keys/detected";
import { maskText } from "@/lib/settings/privacy";
import type {
  KeyCapabilities,
  KeyMetadata,
  KeyProviderId,
  KeySummary,
  KeyUsageResult,
  KeyValidationResult,
} from "@/lib/keys/types";

interface ProviderCatalogEntry {
  provider: KeyProviderId;
  name: string;
  capabilities: KeyCapabilities;
}

const MANAGEMENT_CAPABLE = new Set<KeyProviderId>([
  "openrouter",
  "openai",
  "anthropic",
  "grok",
]);

export function KeysClient() {
  const { privacyMode } = usePrivacy();
  const [keys, setKeys] = useState<KeySummary[]>([]);
  const [detectedApi, setDetectedApi] = useState<DetectedCredentialItem[]>([]);
  const [oauthAccounts, setOauthAccounts] = useState<DetectedCredentialItem[]>([]);
  const [catalog, setCatalog] = useState<ProviderCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [usagePanel, setUsagePanel] = useState<{
    key: KeySummary;
    usage: KeyUsageResult;
  } | null>(null);

  // Add Key dialog
  const [addOpen, setAddOpen] = useState(false);
  const [addProvider, setAddProvider] = useState<KeyProviderId>("openrouter");
  const [addLabel, setAddLabel] = useState("");
  const [addSecret, setAddSecret] = useState("");
  const [addRole, setAddRole] = useState<"api" | "management">("api");
  const [addTeamId, setAddTeamId] = useState("");
  const [addBaseUrl, setAddBaseUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Provision OpenRouter dialog
  const [provOpen, setProvOpen] = useState(false);
  const [provLabel, setProvLabel] = useState("");
  const [provLimit, setProvLimit] = useState("");
  const [provReset, setProvReset] = useState<"daily" | "weekly" | "monthly">(
    "monthly",
  );
  const [provByok, setProvByok] = useState(false);
  const [provMgmtId, setProvMgmtId] = useState("");

  // Rotate dialog
  const [rotateTarget, setRotateTarget] = useState<KeySummary | null>(null);
  const [rotateSecret, setRotateSecret] = useState("");

  // Rename dialog
  const [renameTarget, setRenameTarget] = useState<KeySummary | null>(null);
  const [renameLabel, setRenameLabel] = useState("");
  const [connectDialogOpen, setConnectDialogOpen] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [keysRes, capsRes, detRes] = await Promise.all([
        fetch("/api/keys", { cache: "no-store" }),
        fetch("/api/keys/capabilities", { cache: "no-store" }),
        fetch("/api/keys/detected", { cache: "no-store" }),
      ]);
      const keysData = (await keysRes.json()) as { keys?: KeySummary[] };
      const capsData = (await capsRes.json()) as {
        providers?: ProviderCatalogEntry[];
      };
      const detData = detRes.ok
        ? ((await detRes.json()) as {
            detectedApiAccounts?: DetectedCredentialItem[];
            oauthAccounts?: DetectedCredentialItem[];
          })
        : {};
      setKeys(keysData.keys ?? []);
      setCatalog(capsData.providers ?? []);
      setDetectedApi(detData.detectedApiAccounts ?? []);
      setOauthAccounts(detData.oauthAccounts ?? []);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to load API keys",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  // Auto-clear revealed secrets after 30s
  useEffect(() => {
    if (Object.keys(revealed).length === 0) return;
    const timer = window.setTimeout(() => {
      setRevealed({});
      setVisible({});
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [revealed]);

  // Auto-clear revealed secrets when tab is hidden
  useEffect(() => {
    function onVisibility() {
      if (document.visibilityState === "hidden") {
        setRevealed({});
        setVisible({});
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const managementKeys = useMemo(
    () =>
      keys.filter(
        (k) => k.provider === "openrouter" && k.role === "management",
      ),
    [keys],
  );

  const handleReveal = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetchWithPasskeyRetry(`/api/keys/${id}/reveal`, {
        method: "POST",
      });
      const data = (await res.json()) as { secret?: string; error?: string };
      if (!res.ok || !data.secret) {
        throw new Error(data.error ?? "Failed to reveal secret");
      }
      setRevealed((prev) => ({ ...prev, [id]: data.secret! }));
      setVisible((prev) => ({ ...prev, [id]: true }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Reveal failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleCopy = async (id: string) => {
    const secret = revealed[id];
    if (!secret) return;
    await navigator.clipboard.writeText(secret);
    setCopiedId(id);
    toast.success("Copied secret to clipboard");
    window.setTimeout(() => setCopiedId(null), 2000);
  };

  const handleValidate = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/keys/${id}/validate`, { method: "POST" });
      const data = (await res.json()) as {
        result?: KeyValidationResult;
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error ?? "Validation failed");
      }
      toast.message(`Validation: ${data.result.status}`, {
        description: data.result.message,
      });
      await loadAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Validation failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleUsage = async (id: string) => {
    const key = keys.find((k) => k.id === id);
    if (!key) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/keys/${id}/usage`, { cache: "no-store" });
      const data = (await res.json()) as {
        usage?: KeyUsageResult;
        error?: string;
      };
      if (!res.ok || !data.usage) {
        throw new Error(data.error ?? "Usage lookup failed");
      }
      setUsagePanel({ key, usage: data.usage });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Usage lookup failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeOrDelete = async (key: KeySummary, remote: boolean) => {
    setBusyId(key.id);
    try {
      const res = await fetchWithPasskeyRetry(
        remote ? `/api/keys/${key.id}/revoke` : `/api/keys/${key.id}`,
        {
          method: remote ? "POST" : "DELETE",
          headers: remote ? { "content-type": "application/json" } : undefined,
          body: remote ? JSON.stringify({}) : undefined,
        },
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Operation failed");
      }
      toast.success(remote ? "Key revoked remotely" : "Key removed locally");
      await loadAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Operation failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleAddSubmit = async () => {
    setSubmitting(true);
    try {
      const metadata: KeyMetadata = {};
      if (addProvider === "grok" && addTeamId.trim()) {
        metadata.team_id = addTeamId.trim();
      }
      if (addProvider === "apinex" && addBaseUrl.trim()) {
        metadata.base_url = addBaseUrl.trim();
      }

      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: addProvider,
          label: addLabel.trim(),
          secret: addSecret.trim(),
          role: MANAGEMENT_CAPABLE.has(addProvider) ? addRole : "api",
          metadata,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to save key");

      toast.success("Key encrypted and stored");
      setAddOpen(false);
      setAddLabel("");
      setAddSecret("");
      setAddTeamId("");
      setAddBaseUrl("");
      setAddRole("api");
      await loadAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Save failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleProvisionSubmit = async () => {
    setSubmitting(true);
    try {
      const limitNum = provLimit.trim() ? Number(provLimit.trim()) : undefined;
      const res = await fetch("/api/keys/provision", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: "openrouter",
          label: provLabel.trim(),
          limit: Number.isFinite(limitNum) ? limitNum : undefined,
          limitReset: provReset,
          includeByokInLimit: provByok,
          managementKeyId: provMgmtId || undefined,
        }),
      });
      const data = (await res.json()) as {
        result?: { key: KeySummary; secret: string };
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error ?? "Provisioning failed");
      }

      toast.success("OpenRouter key provisioned");
      setProvOpen(false);
      setProvLabel("");
      setProvLimit("");
      await loadAll();
      setRevealed((prev) => ({
        ...prev,
        [data.result!.key.id]: data.result!.secret,
      }));
      setVisible((prev) => ({ ...prev, [data.result!.key.id]: true }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Provision failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRotateSubmit = async () => {
    if (!rotateTarget) return;
    setSubmitting(true);
    try {
      const payload =
        rotateSecret.trim().length > 0
          ? { newSecret: rotateSecret.trim() }
          : {};
      const res = await fetchWithPasskeyRetry(
        `/api/keys/${rotateTarget.id}/rotate`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = (await res.json()) as {
        result?: { key: KeySummary; secret: string; warning?: string };
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error ?? "Rotation failed");
      }
      toast.success(
        data.result.warning ? `Rotated (${data.result.warning})` : "Key rotated",
      );
      setRotateTarget(null);
      setRotateSecret("");
      await loadAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Rotation failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameSubmit = async () => {
    if (!renameTarget) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/keys/${renameTarget.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: renameLabel.trim() }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Rename failed");
      toast.success("Key renamed");
      setRenameTarget(null);
      setRenameLabel("");
      await loadAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Rename failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportDetected = async (envVarName: string) => {
    setBusyId(`import:${envVarName}`);
    try {
      const res = await fetchWithPasskeyRetry("/api/keys/detected", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ envVarName }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Import failed");
      toast.success(`Imported ${envVarName} into encrypted vault`);
      await loadAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">API Keys</h1>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadAll()}
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              Refresh
            </Button>
            {managementKeys.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setProvMgmtId(managementKeys[0].id);
                  setProvOpen(true);
                }}
              >
                <KeyRound className="size-4" aria-hidden="true" />
                Provision OpenRouter
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              onClick={() => setConnectDialogOpen(true)}
            >
              <KeyRound className="size-4" aria-hidden="true" />
              Connect
            </Button>
            <Button type="button" onClick={() => setAddOpen(true)}>
              <Plus className="size-4" aria-hidden="true" />
              Add key
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading encrypted key vault…
          </div>
        ) : keys.length === 0 ? (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 py-6">
              <div className="flex items-center gap-2.5 text-sm font-medium">
                <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>No API keys saved yet</span>
              </div>
              <Button type="button" size="sm" onClick={() => setAddOpen(true)}>
                <Plus className="size-4" aria-hidden="true" />
                Add Key
              </Button>
            </CardContent>
          </Card>
        ) : (
          <KeysDataGrid
            keys={keys}
            catalog={catalog}
            revealed={revealed}
            visible={visible}
            copiedId={copiedId}
            busyId={busyId}
            privacyMode={privacyMode}
            onReveal={handleReveal}
            onToggleVisible={(id) =>
              setVisible((prev) => ({ ...prev, [id]: !prev[id] }))
            }
            onCopy={handleCopy}
            onValidate={handleValidate}
            onUsage={handleUsage}
            onOpenRotate={(key) => {
              setRotateTarget(key);
              setRotateSecret("");
            }}
            onEditLabel={(key) => {
              setRenameTarget(key);
              setRenameLabel(key.label);
            }}
            onRevokeOrDelete={handleRevokeOrDelete}
          />
        )}

        {/* Detected Local Credentials (only shown when non-empty) */}
        {(detectedApi.length > 0 || oauthAccounts.length > 0) ? (
          <Card>
            <CardHeader className="py-3">
              <CardTitle className="text-base">
                Detected Local Credentials ({detectedApi.length + oauthAccounts.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {detectedApi.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">
                      {item.provider} · {maskText(item.label, privacyMode)}
                    </div>
                    <div className="truncate text-muted-foreground">
                      {item.source}
                    </div>
                  </div>
                  {item.category === "env_api_key" && item.canImportToVault && item.envVarName ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busyId === `import:${item.envVarName}`}
                      onClick={() => void handleImportDetected(item.envVarName!)}
                    >
                      Import
                    </Button>
                  ) : item.category === "env_api_key" ? (
                    <Badge variant="info-light" size="xs">
                      In Vault
                    </Badge>
                  ) : (
                    <Badge variant="success-light" size="xs">
                      Connected
                    </Badge>
                  )}
                </div>
              ))}
              {oauthAccounts.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">
                      {item.provider} · {maskText(item.label, privacyMode)}
                    </div>
                    <div className="truncate text-muted-foreground">
                      {item.source}
                    </div>
                  </div>
                  <Badge variant="success-light" size="xs">
                    OAuth
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}

        {usagePanel ? (
          <Card>
            <CardHeader className="flex flex-row items-start justify-between">
              <CardTitle className="flex items-center gap-2">
                <span>{maskText(usagePanel.key.label, privacyMode)} Usage</span>
                <Badge variant="info-light" size="sm">
                  {usagePanel.usage.quality}
                </Badge>
              </CardTitle>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setUsagePanel(null)}
              >
                Close
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {usagePanel.usage.windows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {usagePanel.usage.note ?? "No usage windows returned."}
                </p>
              ) : (
                usagePanel.usage.windows.map((w) => (
                  <div key={w.id} className="space-y-1.5">
                    <div className="flex justify-between text-sm">
                      <span className="font-medium">{w.label}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {w.usedPercent !== undefined
                          ? `${w.usedPercent}% used`
                          : w.remaining !== undefined
                            ? `${w.remaining} ${w.unit ?? ""} remaining`
                            : "—"}
                      </span>
                    </div>
                    {w.usedPercent !== undefined ? (
                      <Progress value={w.usedPercent} />
                    ) : null}
                    {w.note ? (
                      <p className="text-xs text-muted-foreground">{w.note}</p>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}

        {/* Add Key Dialog */}
        <Dialog open={addOpen} onOpenChange={setAddOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add API or Management Key</DialogTitle>
              <DialogDescription>
                Stored encrypted with AES-256-GCM. Keys added here also enable
                multi-account monitoring on the Dashboard.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label>Provider</Label>
                <Select
                  value={addProvider}
                  onValueChange={(value) => {
                    if (value) {
                      const next = value as KeyProviderId;
                      setAddProvider(next);
                      if (!MANAGEMENT_CAPABLE.has(next)) setAddRole("api");
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {catalog.map((c) => (
                      <SelectItem key={c.provider} value={c.provider}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {MANAGEMENT_CAPABLE.has(addProvider) ? (
                <div className="space-y-1.5">
                  <Label>Role</Label>
                  <Select
                    value={addRole}
                    onValueChange={(value) => {
                      if (value === "api" || value === "management") {
                        setAddRole(value);
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="api">Standard API Key</SelectItem>
                      <SelectItem value="management">
                        Management / Admin Key
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="add-key-label">Label</Label>
                <Input
                  id="add-key-label"
                  value={addLabel}
                  onChange={(e) => setAddLabel(e.target.value)}
                  placeholder="e.g. Work Account"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="add-key-secret">Secret</Label>
                <Input
                  id="add-key-secret"
                  type="password"
                  value={addSecret}
                  onChange={(e) => setAddSecret(e.target.value)}
                  placeholder="sk-..."
                />
              </div>

              {addProvider === "grok" && addRole === "management" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="add-xai-team">xAI Team ID</Label>
                  <Input
                    id="add-xai-team"
                    value={addTeamId}
                    onChange={(e) => setAddTeamId(e.target.value)}
                    placeholder="Team ID for prepaid balance"
                  />
                </div>
              ) : null}

              {addProvider === "apinex" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="add-apinex-base">
                    Base URL (optional, defaults to https://api.apinex.bond/v1)
                  </Label>
                  <Input
                    id="add-apinex-base"
                    value={addBaseUrl}
                    onChange={(e) => setAddBaseUrl(e.target.value)}
                    placeholder="https://api.apinex.bond/v1"
                  />
                </div>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={submitting || !addLabel.trim() || !addSecret.trim()}
                onClick={() => void handleAddSubmit()}
              >
                {submitting ? "Saving…" : "Save key"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Provision OpenRouter Dialog */}
        <Dialog open={provOpen} onOpenChange={setProvOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Provision OpenRouter Key</DialogTitle>
              <DialogDescription>
                Creates a new scoped OpenRouter API key using your management
                key.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label htmlFor="prov-label">Label</Label>
                <Input
                  id="prov-label"
                  value={provLabel}
                  onChange={(e) => setProvLabel(e.target.value)}
                  placeholder="e.g. Local Dev"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="prov-limit">USD Limit (optional)</Label>
                <Input
                  id="prov-limit"
                  type="number"
                  value={provLimit}
                  onChange={(e) => setProvLimit(e.target.value)}
                  placeholder="10"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Limit Reset</Label>
                <Select
                  value={provReset}
                  onValueChange={(v) => {
                    if (v === "daily" || v === "weekly" || v === "monthly") {
                      setProvReset(v);
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">Daily</SelectItem>
                    <SelectItem value="weekly">Weekly</SelectItem>
                    <SelectItem value="monthly">Monthly</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="prov-byok">Include BYOK in limit</Label>
                <Switch
                  id="prov-byok"
                  checked={provByok}
                  onCheckedChange={setProvByok}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setProvOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={submitting || !provLabel.trim()}
                onClick={() => void handleProvisionSubmit()}
              >
                {submitting ? "Provisioning…" : "Provision key"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Rotate Key Dialog */}
        <Dialog
          open={Boolean(rotateTarget)}
          onOpenChange={(open) => {
            if (!open) setRotateTarget(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rotate Key: {rotateTarget?.label}</DialogTitle>
              <DialogDescription>
                {rotateTarget?.provider === "openrouter" &&
                rotateTarget.role === "api"
                  ? "Leave blank to rotate automatically via OpenRouter Management API, or enter a replacement secret to rotate locally."
                  : "Enter the new replacement secret to rotate this key in-place and update its lastRotatedAt timestamp."}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <Label htmlFor="rotate-secret">New Secret</Label>
              <Input
                id="rotate-secret"
                type="password"
                value={rotateSecret}
                onChange={(e) => setRotateSecret(e.target.value)}
                placeholder={
                  rotateTarget?.provider === "openrouter" &&
                  rotateTarget.role === "api"
                    ? "Optional for OpenRouter auto-rotation"
                    : "Paste new secret"
                }
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRotateTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={
                  submitting ||
                  (!(
                    rotateTarget?.provider === "openrouter" &&
                    rotateTarget.role === "api"
                  ) &&
                    !rotateSecret.trim())
                }
                onClick={() => void handleRotateSubmit()}
              >
                {submitting ? "Rotating…" : "Rotate key"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Rename Key Dialog */}
        <Dialog
          open={Boolean(renameTarget)}
          onOpenChange={(open) => {
            if (!open) setRenameTarget(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rename Key</DialogTitle>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <Label htmlFor="rename-label">New Label</Label>
              <Input
                id="rename-label"
                value={renameLabel}
                onChange={(e) => setRenameLabel(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenameTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={submitting || !renameLabel.trim()}
                onClick={() => void handleRenameSubmit()}
              >
                Save
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <ConnectAccountDialog
          open={connectDialogOpen}
          onOpenChange={setConnectDialogOpen}
          onConnected={() => {
            void loadAll();
          }}
        />
      </div>
    </AppShell>
  );
}
