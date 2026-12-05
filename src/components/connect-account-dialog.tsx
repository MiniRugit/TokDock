"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Plus, Terminal } from "lucide-react";
import { toast } from "sonner";
import { ProviderLogo } from "@/components/provider-logo";
import { fetchWithPasskeyRetry } from "@/lib/auth/passkey-client";
import { Badge } from "@/components/reui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PROVIDER_CATALOG } from "@/components/dashboard/provider-catalog";
import { KEY_PROVIDER_IDS, type KeyMetadata, type KeyProviderId } from "@/lib/keys/types";
import type { ProviderId } from "@/lib/providers/types";

const KEY_BACKED_MAP: Partial<Record<ProviderId, KeyProviderId>> = {
  openrouter: "openrouter",
  opencode: "opencode-zen",
  "opencode-go": "opencode-go",
  cursor: "cursor",
  grok: "grok",
  "grok-bot": "grok-bot",
  claude: "claude",
  codex: "codex",
  groq: "groq",
  gemini: "gemini",
  apinex: "apinex",
  deepseek: "deepseek",
  openai: "openai",
  anthropic: "anthropic",
  "google-ai-studio": "google-ai-studio",
  nvidia: "nvidia",
  mistral: "mistral",
  moonshot: "moonshot",
  copilot: "copilot",
  antigravity: "antigravity",
  elevenlabs: "elevenlabs",
  deepinfra: "deepinfra",
  fireworks: "fireworks",
};

const MANAGEMENT_CAPABLE = new Set<KeyProviderId>([
  "openrouter",
  "openai",
  "anthropic",
  "grok",
]);

const CLI_TIPS: Partial<Record<ProviderId, string>> = {
  antigravity: "Auto-detected from Antigravity Desktop or `agy` CLI.",
  claude: "Auto-detected from `claude` CLI session.",
  codex: "Auto-detected from `codex` CLI (`~/.codex/auth.json`).",
  cursor: "Auto-detected from Cursor Desktop.",
  "grok-bot": "Auto-detected from Grok Bot or Cursor Desktop.",
  gemini: "Auto-detected from `gemini` CLI (`~/.gemini/oauth_creds.json`).",
  copilot: "Auto-detected from `gh auth login`.",
  windsurf: "Auto-detected from Windsurf Desktop.",
  vertexai: "Connect via Google Cloud OAuth below or `gcloud auth application-default login`.",
};

export function ConnectAccountDialog({
  open,
  onOpenChange,
  initialProvider = "openrouter",
  onConnected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialProvider?: ProviderId;
  onConnected?: (provider: ProviderId) => void;
}) {
  const [provider, setProvider] = useState<ProviderId>(initialProvider);
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState("");
  const [isManagement, setIsManagement] = useState(false);
  const [teamId, setTeamId] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [vertexAccounts, setVertexAccounts] = useState<
    Array<{
      account: string;
      active: boolean;
      tokenValid: boolean;
      projects: Array<{ id: string; name?: string }>;
    }>
  >([]);
  const [vertexLoading, setVertexLoading] = useState(false);
  const [vertexLoggingIn, setVertexLoggingIn] = useState(false);

  useEffect(() => {
    if (!open || provider !== "vertexai") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setVertexLoading(true);
      fetch("/api/auth/vertexai", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { accounts?: typeof vertexAccounts } | null) => {
          if (!cancelled && data?.accounts) {
            setVertexAccounts(data.accounts);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setVertexLoading(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, provider]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      setProvider(initialProvider);
      setLabel("");
      setSecret("");
      setIsManagement(false);
      setTeamId("");
      setBaseUrl("");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, initialProvider]);

  const entry = useMemo(
    () => PROVIDER_CATALOG.find((p) => p.id === provider) ?? PROVIDER_CATALOG[0],
    [provider],
  );

  const keyProviderId = KEY_BACKED_MAP[provider];
  const supportsStoredKey =
    keyProviderId !== undefined &&
    (KEY_PROVIDER_IDS as readonly string[]).includes(keyProviderId);
  const supportsManagement =
    keyProviderId !== undefined && MANAGEMENT_CAPABLE.has(keyProviderId);
  const cliTip = CLI_TIPS[provider];

  const handleVertexLogin = async () => {
    setVertexLoggingIn(true);
    try {
      const res = await fetchWithPasskeyRetry("/api/auth/vertexai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "login" }),
      });
      const data = (await res.json()) as {
        accounts?: typeof vertexAccounts;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? "Google Cloud OAuth failed");
      }
      if (data.accounts) {
        setVertexAccounts(data.accounts);
      }
      toast.success("Google Cloud account connected for Vertex AI");
      onConnected?.("vertexai");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to connect Google Cloud account",
      );
    } finally {
      setVertexLoggingIn(false);
    }
  };

  const handleSave = async () => {
    if (!keyProviderId || !secret.trim()) return;
    const resolvedLabel = label.trim() || entry.name;
    const role = supportsManagement && isManagement ? "management" : "api";
    setSaving(true);
    try {
      const metadata: KeyMetadata = {};
      if (keyProviderId === "grok" && teamId.trim()) {
        metadata.team_id = teamId.trim();
      }
      if (keyProviderId === "apinex" && baseUrl.trim()) {
        metadata.base_url = baseUrl.trim();
      }

      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: keyProviderId,
          label: resolvedLabel,
          secret: secret.trim(),
          role,
          metadata,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to save account key");
      }

      toast.success(`Connected ${entry.name} (${resolvedLabel})`);
      onOpenChange(false);
      onConnected?.(provider);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to connect account",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ProviderLogo provider={entry.id} size="sm" />
            <span>Connect {entry.name}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3.5 py-1">
          <div className="space-y-1.5">
            <Label>Provider</Label>
            <Select
              value={provider}
              onValueChange={(value) => {
                if (value) {
                  setProvider(value as ProviderId);
                  setIsManagement(false);
                }
              }}
            >
              <SelectTrigger>
                <SelectValue>{entry.name}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {PROVIDER_CATALOG.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {cliTip ? (
            <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <Terminal className="size-3.5 shrink-0 text-foreground" aria-hidden="true" />
              <span>{cliTip}</span>
            </div>
          ) : null}

          {provider === "vertexai" ? (
            <div className="space-y-2.5 rounded-lg border p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">
                  Google Cloud Accounts
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={vertexLoggingIn}
                  onClick={() => void handleVertexLogin()}
                >
                  <Plus className="mr-1 size-3.5" aria-hidden="true" />
                  {vertexLoggingIn ? "Waiting for OAuth…" : "Add Google Cloud Account"}
                </Button>
              </div>
              {vertexLoading ? (
                <div className="text-muted-foreground">Checking gcloud accounts…</div>
              ) : vertexAccounts.length > 0 ? (
                <div className="space-y-1.5">
                  {vertexAccounts.map((acc) => (
                    <div
                      key={acc.account}
                      className="flex items-center justify-between gap-2 rounded border bg-muted/30 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{acc.account}</div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {acc.projects.length} project(s)
                        </div>
                      </div>
                      <Badge variant={acc.tokenValid ? "success-light" : "warning-light"} size="xs">
                        {acc.tokenValid ? "Token OK" : "Re-auth"}
                      </Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-muted-foreground">
                  No gcloud accounts detected yet.
                </div>
              )}
            </div>
          ) : null}

          {supportsStoredKey ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="connect-secret">API Key / OAuth Token</Label>
                <Input
                  id="connect-secret"
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="Paste key or token"
                  autoFocus
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="connect-label">Account Label</Label>
                <Input
                  id="connect-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={`Optional (defaults to ${entry.name})`}
                />
              </div>

              {supportsManagement ? (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={isManagement}
                    onChange={(e) => setIsManagement(e.target.checked)}
                  />
                  Management / Admin key (for org costs &amp; balance)
                </label>
              ) : null}

              {keyProviderId === "grok" && isManagement ? (
                <div className="space-y-1.5">
                  <Label htmlFor="connect-xai-team">xAI Team ID</Label>
                  <Input
                    id="connect-xai-team"
                    value={teamId}
                    onChange={(e) => setTeamId(e.target.value)}
                    placeholder="Team ID for prepaid balance"
                  />
                </div>
              ) : null}

              {keyProviderId === "apinex" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="connect-apinex-url">Base URL (optional)</Label>
                  <Input
                    id="connect-apinex-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.apinex.bond/v1"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
          {supportsStoredKey ? (
            <Button
              type="button"
              disabled={saving || !secret.trim()}
              onClick={() => void handleSave()}
            >
              <CheckCircle2 className="size-4" aria-hidden="true" />
              {saving ? "Connecting…" : "Connect"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
