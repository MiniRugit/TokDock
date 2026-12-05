"use client";

import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/reui/badge";
import {
  DataGrid,
  dataGridFeatures,
} from "@/components/reui/data-grid/data-grid";
import { DataGridPagination } from "@/components/reui/data-grid/data-grid-pagination";
import { DataGridScrollArea } from "@/components/reui/data-grid/data-grid-scroll-area";
import { DataGridTable } from "@/components/reui/data-grid/data-grid-table";
import {
  Frame,
  FrameDescription,
  FrameFooter,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/reui/frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useTable,
  type ColumnDef,
  type PaginationState,
  type SortingState,
} from "@tanstack/react-table";
import type {
  KeyCapabilities,
  KeyProviderId,
  KeySummary,
} from "@/lib/keys/types";
import { maskText } from "@/lib/settings/privacy";

interface ProviderCatalogEntry {
  provider: KeyProviderId;
  name: string;
  capabilities: KeyCapabilities;
}

interface KeysDataGridProps {
  keys: KeySummary[];
  catalog: ProviderCatalogEntry[];
  revealed: Record<string, string>;
  visible: Record<string, boolean>;
  copiedId: string | null;
  busyId: string | null;
  privacyMode?: boolean;
  onReveal: (id: string) => void;
  onToggleVisible: (id: string) => void;
  onCopy: (id: string) => void;
  onValidate: (id: string) => void;
  onUsage: (id: string) => void;
  onOpenRotate: (key: KeySummary) => void;
  onEditLabel: (key: KeySummary) => void;
  onRevokeOrDelete: (key: KeySummary, remote: boolean) => void;
}

function formatAge(iso?: string): string {
  if (!iso) return "Never";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "—";
  const diffDays = Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "1d ago";
  return `${diffDays}d ago`;
}

function validationBadgeVariant(
  status?: KeySummary["lastValidationStatus"],
): "success-light" | "destructive-light" | "warning-light" | "outline" {
  if (status === "valid") return "success-light";
  if (status === "invalid" || status === "error") return "destructive-light";
  if (status === "unsupported") return "warning-light";
  return "outline";
}

export function KeysDataGrid({
  keys,
  catalog,
  revealed,
  visible,
  copiedId,
  busyId,
  privacyMode = false,
  onReveal,
  onToggleVisible,
  onCopy,
  onValidate,
  onUsage,
  onOpenRotate,
  onEditLabel,
  onRevokeOrDelete,
}: KeysDataGridProps) {
  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [sorting, setSorting] = useState<SortingState>([
    { id: "updatedAt", desc: true },
  ]);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  });

  const catalogMap = useMemo(
    () => new Map(catalog.map((c) => [c.provider, c])),
    [catalog],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return keys.filter((item) => {
      if (providerFilter !== "all" && item.provider !== providerFilter) {
        return false;
      }
      if (roleFilter !== "all" && item.role !== roleFilter) {
        return false;
      }
      if (!q) return true;
      return [item.label, item.provider, item.email ?? "", item.fingerprint]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [keys, search, providerFilter, roleFilter]);

  const columns = useMemo<ColumnDef<typeof dataGridFeatures, KeySummary>[]>(
    () => [
      {
        accessorKey: "label",
        header: "Key",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-0.5 min-w-36">
              <div className="flex items-center gap-1.5 font-medium">
                <span>{maskText(item.label, privacyMode, "Key (masked)")}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Rename ${item.label}`}
                  onClick={() => onEditLabel(item)}
                >
                  <Pencil className="size-3" aria-hidden="true" />
                </Button>
              </div>
              <div className="text-xs text-muted-foreground font-mono">
                {privacyMode ? "••••••" : item.fingerprint}
                {item.email ? ` · ${maskText(item.email, privacyMode)}` : ""}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "provider",
        header: "Provider",
        cell: ({ row }) => {
          const item = row.original;
          const entry = catalogMap.get(item.provider);
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm">{entry?.name ?? item.provider}</span>
              <Badge
                variant={item.role === "management" ? "info-light" : "outline"}
                size="xs"
              >
                {item.role}
              </Badge>
            </div>
          );
        },
      },
      {
        accessorKey: "lastValidationStatus",
        header: "Status",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-0.5">
              <Badge
                variant={validationBadgeVariant(item.lastValidationStatus)}
                size="sm"
              >
                {item.lastValidationStatus ?? "unverified"}
              </Badge>
              {item.lastValidationMessage ? (
                <div className="max-w-48 truncate text-xs text-muted-foreground">
                  {item.lastValidationMessage}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        accessorKey: "lastRotatedAt",
        header: "Last Rotated",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="text-xs text-muted-foreground">
              {item.lastRotatedAt ? (
                <span title={new Date(item.lastRotatedAt).toLocaleString()}>
                  {formatAge(item.lastRotatedAt)}
                </span>
              ) : (
                <span>Never</span>
              )}
            </div>
          );
        },
      },
      {
        id: "secret",
        header: "Secret",
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          const raw = revealed[item.id];
          const isShown = Boolean(visible[item.id]);
          const busy = busyId === item.id;

          if (privacyMode) {
            return (
              <span className="text-xs text-muted-foreground">Hidden</span>
            );
          }

          if (!raw) {
            return (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => onReveal(item.id)}
              >
                <Eye className="size-3" aria-hidden="true" />
                Reveal
              </Button>
            );
          }

          return (
            <div className="flex items-center gap-1">
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs font-mono">
                {isShown ? `${raw.slice(0, 14)}…` : "••••••••••••"}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={isShown ? "Hide secret" : "Show secret"}
                onClick={() => onToggleVisible(item.id)}
              >
                {isShown ? (
                  <EyeOff className="size-3" aria-hidden="true" />
                ) : (
                  <Eye className="size-3" aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Copy secret"
                onClick={() => onCopy(item.id)}
              >
                {copiedId === item.id ? (
                  <Check className="size-3 text-emerald-500" aria-hidden="true" />
                ) : (
                  <Copy className="size-3" aria-hidden="true" />
                )}
              </Button>
            </div>
          );
        },
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          const caps = catalogMap.get(item.provider)?.capabilities;
          const busy = busyId === item.id;
          return (
            <div className="flex flex-wrap items-center gap-1">
              {caps?.validate ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  onClick={() => onValidate(item.id)}
                >
                  {busy ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  ) : null}
                  Validate
                </Button>
              ) : null}
              {caps?.usage ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  onClick={() => onUsage(item.id)}
                >
                  Usage
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => onOpenRotate(item)}
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                Rotate
              </Button>
              {caps?.revoke && item.keyHash ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  disabled={busy}
                  onClick={() => onRevokeOrDelete(item, true)}
                >
                  <ShieldAlert className="size-3" aria-hidden="true" />
                  Revoke
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Delete ${item.label}`}
                  disabled={busy}
                  onClick={() => onRevokeOrDelete(item, false)}
                >
                  <Trash2 className="size-3 text-destructive" aria-hidden="true" />
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [
      busyId,
      catalogMap,
      copiedId,
      onCopy,
      onEditLabel,
      onOpenRotate,
      onReveal,
      onRevokeOrDelete,
      onToggleVisible,
      onUsage,
      onValidate,
      revealed,
      visible,
    ],
  );

  const table = useTable({
    features: dataGridFeatures,
    data: filtered,
    columns,
    getRowId: (row) => row.id,
    state: {
      sorting,
      pagination,
    },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
  });

  return (
    <Frame>
      <FrameHeader className="flex flex-col items-start justify-between gap-3 text-left sm:flex-row sm:items-center">
        <div>
          <FrameTitle>Encrypted API Key Vault</FrameTitle>
          <FrameDescription>
            AES-256-GCM encrypted at rest; revealed secrets auto-clear after 30s
            or when the tab is hidden.
          </FrameDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter keys…"
              aria-label="Filter keys"
              className="h-8 w-44 pl-8 text-xs"
            />
          </div>

          <Select
            value={providerFilter}
            onValueChange={(value) => {
              if (value) setProviderFilter(value);
            }}
          >
            <SelectTrigger className="h-8 w-44 text-xs" aria-label="Filter by provider">
              <SelectValue>
                {providerFilter === "all"
                  ? "All providers"
                  : catalogMap.get(providerFilter as KeyProviderId)?.name ??
                    providerFilter}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All providers</SelectItem>
              {catalog.map((c) => (
                <SelectItem key={c.provider} value={c.provider}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={roleFilter}
            onValueChange={(value) => {
              if (value) setRoleFilter(value);
            }}
          >
            <SelectTrigger className="h-8 w-36 text-xs" aria-label="Filter by role">
              <SelectValue>
                {roleFilter === "all"
                  ? "All roles"
                  : roleFilter === "management"
                    ? "Management"
                    : "API"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All roles</SelectItem>
              <SelectItem value="api">API</SelectItem>
              <SelectItem value="management">Management</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </FrameHeader>

      <DataGrid
        table={table}
        recordCount={filtered.length}
        tableLayout={{ dense: true, headerBorder: true, rowBorder: true }}
      >
        <FramePanel>
          <DataGridScrollArea>
            <DataGridTable />
          </DataGridScrollArea>
        </FramePanel>
        <FrameFooter>
          <DataGridPagination />
        </FrameFooter>
      </DataGrid>
    </Frame>
  );
}
