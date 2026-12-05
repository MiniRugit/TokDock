"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  CreditCard,
  Fingerprint,
  FolderGit2,
  KeyRound,
  Moon,
  Plus,
  Route,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";
import { toast } from "sonner";
import { ConnectAccountDialog } from "@/components/connect-account-dialog";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  authenticateTouchIdPasskey,
  fetchPasskeyStatus,
  type PasskeyStatusClient,
} from "@/lib/auth/passkey-client";
import type { ProviderId } from "@/lib/providers/types";

const NAV_GROUPS = [
  {
    label: "Monitoring",
    items: [
      { href: "/", label: "Overview", icon: Activity },
      { href: "/subscriptions", label: "Subscriptions & Costs", icon: CreditCard },
      { href: "/free-ai", label: "Free AI Finder", icon: Sparkles },
      { href: "/router", label: "Smart Router", icon: Route },
      { href: "/projects", label: "Project Analytics", icon: FolderGit2 },
    ],
  },
  {
    label: "Vault",
    items: [{ href: "/keys", label: "API Keys", icon: KeyRound }],
  },
  {
    label: "System",
    items: [{ href: "/settings", label: "Settings & Security", icon: Settings }],
  },
] as const;

export function AppShell({
  children,
  onAccountConnected,
}: {
  children: ReactNode;
  onAccountConnected?: (provider: ProviderId) => void;
}) {
  const pathname = usePathname();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [passkeyStatus, setPasskeyStatus] =
    useState<PasskeyStatusClient | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      setPasskeyStatus(await fetchPasskeyStatus());
    } catch {
      // Ignore transient status failures.
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setMounted(true);
      void loadStatus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadStatus]);

  const handleUnlock = async () => {
    setUnlocking(true);
    try {
      await authenticateTouchIdPasskey();
      toast.success("Touch ID session unlocked");
      await loadStatus();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Touch ID verification failed",
      );
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "240px",
        } as React.CSSProperties
      }
    >
      <Sidebar collapsible="icon">
        <SidebarHeader className="gap-3 p-3">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                render={<Link href="/" />}
                tooltip="TokDock"
                aria-label="TokDock home"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Activity className="size-4" aria-hidden="true" />
                </span>
                <span className="grid flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                  <span className="truncate font-semibold">TokDock</span>
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>

          <Button
            type="button"
            size="sm"
            className="w-full justify-start gap-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
            onClick={() => setConnectOpen(true)}
          >
            <Plus className="size-4 shrink-0" aria-hidden="true" />
            <span className="group-data-[collapsible=icon]:hidden">
              Connect Account
            </span>
          </Button>
        </SidebarHeader>

        <SidebarContent>
          {NAV_GROUPS.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarMenu>
                {group.items.map((item) => {
                  const active =
                    item.href === "/"
                      ? pathname === "/"
                      : pathname.startsWith(item.href);
                  const Icon = item.icon;
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={item.label}
                        render={<Link href={item.href} />}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </SidebarContent>
      </Sidebar>

      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-3 border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="flex items-center gap-2">
            <SidebarTrigger />
          </div>

          <div className="flex items-center gap-2">
            {passkeyStatus?.enabled && !passkeyStatus.verified ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={unlocking || !passkeyStatus.hostSupported}
                onClick={() => void handleUnlock()}
              >
                <Fingerprint className="size-3.5" aria-hidden="true" />
                {unlocking ? "Verifying…" : "Unlock Touch ID"}
              </Button>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Toggle color theme"
              onClick={() =>
                setTheme(resolvedTheme === "dark" ? "light" : "dark")
              }
            >
              {mounted && resolvedTheme === "dark" ? (
                <Sun className="size-4" aria-hidden="true" />
              ) : (
                <Moon className="size-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          {children}
        </main>
      </SidebarInset>

      <ConnectAccountDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        onConnected={onAccountConnected}
      />
    </SidebarProvider>
  );
}
