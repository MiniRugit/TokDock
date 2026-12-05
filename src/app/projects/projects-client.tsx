"use client";

import { useEffect, useState } from "react";
import { Download, FolderGit2, GitBranch } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { usePrivacy } from "@/components/privacy-provider";
import { Badge } from "@/components/reui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Frame,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@/components/reui/frame";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ProjectAnalyticsReport } from "@/lib/analytics/projects";

export function ProjectsClient() {
  const { privacyMode: globalPrivacy } = usePrivacy();
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<
    (ProjectAnalyticsReport & { privacyMode?: boolean }) | null
  >(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/analytics/projects?days=${days}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: ProjectAnalyticsReport & { privacyMode?: boolean }) => {
        if (active) setReport(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [days]);

  const privacyMode = globalPrivacy || Boolean(report?.privacyMode);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <FolderGit2 className="size-5" /> Project Analytics
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="h-8 rounded-md border bg-background px-2 text-xs"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={365}>Last 1 year</option>
            </select>
            <a
              href={`/api/analytics/projects?days=${days}&public=true&format=markdown`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium hover:bg-muted"
            >
              <Download className="size-3.5" /> Markdown
            </a>
            <a
              href={`/api/analytics/projects?days=${days}&public=true&format=json`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium hover:bg-muted"
            >
              <Download className="size-3.5" /> JSON
            </a>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Card className="py-0">
            <CardContent className="px-3.5 py-2.5">
              <div className="text-xs text-muted-foreground">Total Tokens</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">
                {report ? report.totalTokens.toLocaleString() : "—"}
              </div>
            </CardContent>
          </Card>
          <Card className="py-0">
            <CardContent className="px-3.5 py-2.5">
              <div className="text-xs text-muted-foreground">Est. API Value</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {!report
                  ? "—"
                  : privacyMode
                    ? "$•••"
                    : `$${report.totalEstimatedApiUsd.toFixed(2)}`}
              </div>
            </CardContent>
          </Card>
          <Card className="py-0">
            <CardContent className="px-3.5 py-2.5">
              <div className="text-xs text-muted-foreground">Projects</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">
                {report ? report.totalProjects : "—"}
              </div>
            </CardContent>
          </Card>
        </div>

        <Frame>
          <FrameHeader className="py-3">
            <FrameTitle>Projects ({report?.totalProjects ?? 0})</FrameTitle>
          </FrameHeader>
          <FramePanel className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Project</TableHead>
                  <TableHead>Providers</TableHead>
                  <TableHead className="text-right">Sessions</TableHead>
                  <TableHead className="text-right">Events</TableHead>
                  <TableHead className="text-right">Total Tokens</TableHead>
                  <TableHead className="text-right">Est. API Eq.</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(report?.projects ?? []).map((p, idx) => {
                  const isAltro = p.projectKey === "Altro";
                  const displayName =
                    privacyMode && !isAltro
                      ? `Project ${idx + 1}`
                      : p.displayName;
                  return (
                    <TableRow key={p.projectKey}>
                      <TableCell>
                        <div className="flex items-center gap-2 font-medium">
                          <span>{displayName}</span>
                          {!privacyMode && p.gitBranch && (
                            <Badge variant="outline" className="gap-1 text-[10px]">
                              <GitBranch className="size-3" /> {p.gitBranch}
                            </Badge>
                          )}
                        </div>
                        {!privacyMode && !isAltro && p.projectKey !== p.displayName ? (
                          <div className="truncate font-mono text-xs text-muted-foreground">
                            {p.projectKey}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {p.providers.map((prov) => (
                            <Badge key={prov} variant="secondary">
                              {prov}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {p.sessions}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {p.events.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {p.totalTokens.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-medium">
                        {privacyMode ? "$•••" : `$${p.estimatedApiUsd.toFixed(2)}`}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </FramePanel>
        </Frame>
      </div>
    </AppShell>
  );
}
