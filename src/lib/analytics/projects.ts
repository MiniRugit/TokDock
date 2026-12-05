import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { queryTokenUsage } from "@/lib/collector";
import { calculateEventCostSync } from "@/lib/pricing/calculator";
import { loadPricingCatalog } from "@/lib/pricing/catalog";
import { maskEmail } from "@/lib/settings/privacy";

const execFileAsync = promisify(execFile);

export interface ProjectAnalyticsRow {
  projectKey: string;
  displayName: string;
  gitBranch?: string;
  sessions: number;
  events: number;
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  estimatedApiUsd: number;
  providers: string[];
  topModels: Array<{ model: string; tokens: number; estimatedApiUsd: number }>;
}

export interface ProjectAnalyticsReport {
  generatedAt: string;
  days: number;
  sanitizedPublic: boolean;
  totalProjects: number;
  totalTokens: number;
  totalEstimatedApiUsd: number;
  projects: ProjectAnalyticsRow[];
}

async function detectGitBranch(dirPath: string): Promise<string | undefined> {
  if (!dirPath.startsWith("/") || !existsSync(join(dirPath, ".git"))) {
    return undefined;
  }
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", dirPath, "rev-parse", "--abbrev-ref", "HEAD"],
      { timeout: 1500 },
    );
    const branch = stdout.trim();
    return branch || undefined;
  } catch {
    return undefined;
  }
}

export function isPromptLikeProjectName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (
    /^(?:agisci[-_ ]come|leggi[-_ ](?:il[-_ ])?passaggio|scrivi[-_ ]|crea[-_ ]un|analizza[-_ ]|spiega[-_ ]|rispondi[-_ ]|genera[-_ ]|trova[-_ ]|fammi[-_ ]|vorrei[-_ ]|puoi[-_ ]|act[-_ ]as[-_ ]|you[-_ ]are[-_ ]|please[-_ ]|help[-_ ]me[-_ ]|write[-_ ]a[-_ ]|review[-_ ]this[-_ ]|summarize[-_ ]|translate[-_ ]|fix[-_ ]this[-_ ])/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  const words = trimmed.split(/[-_\s]+/).filter(Boolean);
  return trimmed.length > 42 && words.length >= 5;
}

export function sanitizePublicProjectName(projectKey: string): string {
  const base = projectKey.includes("/") ? basename(projectKey) : projectKey;
  return base.includes("@") ? maskEmail(base) : base;
}

export async function computeProjectAnalytics(options: {
  days?: number;
  sanitizedPublic?: boolean;
  nowMs?: number;
} = {}): Promise<ProjectAnalyticsReport> {
  const days = options.days ?? 30;
  const sanitizedPublic = options.sanitizedPublic ?? false;
  const nowMs = options.nowMs ?? Date.now();

  const [events, catalog] = await Promise.all([
    queryTokenUsage({ days, nowMs }),
    loadPricingCatalog(),
  ]);

  const byProj = new Map<
    string,
    {
      sessions: Set<string>;
      providers: Set<string>;
      models: Map<string, { tokens: number; usd: number }>;
      events: number;
      input: number;
      cached: number;
      output: number;
      reasoning: number;
      total: number;
      usd: number;
    }
  >();

  for (const ev of events) {
    const priced = calculateEventCostSync(
      ev,
      catalog.snapshot.entries,
      catalog.overrides,
    );
    const evTok =
      ev.inputTokens +
      ev.cachedInputTokens +
      ev.cacheWriteTokens +
      ev.outputTokens;

    const projectName = basename(ev.projectKey);
    const key = isPromptLikeProjectName(projectName)
      ? "Altro"
      : sanitizedPublic ? sanitizePublicProjectName(ev.projectKey) : ev.projectKey;

    let entry = byProj.get(key);
    if (!entry) {
      entry = {
        sessions: new Set(),
        providers: new Set(),
        models: new Map(),
        events: 0,
        input: 0,
        cached: 0,
        output: 0,
        reasoning: 0,
        total: 0,
        usd: 0,
      };
      byProj.set(key, entry);
    }

    entry.sessions.add(ev.sessionId);
    entry.providers.add(ev.provider);
    entry.events += 1;
    entry.input += ev.inputTokens;
    entry.cached += ev.cachedInputTokens;
    entry.output += ev.outputTokens;
    entry.reasoning += ev.reasoningTokens;
    entry.total += evTok;
    entry.usd += priced.costUsd;

    const m = entry.models.get(ev.model) ?? { tokens: 0, usd: 0 };
    m.tokens += evTok;
    m.usd += priced.costUsd;
    entry.models.set(ev.model, m);
  }

  const projects: ProjectAnalyticsRow[] = [];
  let totalTokens = 0;
  let totalUsd = 0;

  for (const [key, entry] of byProj.entries()) {
    totalTokens += entry.total;
    totalUsd += entry.usd;
    const gitBranch = sanitizedPublic ? undefined : await detectGitBranch(key);
    const topModels = Array.from(entry.models.entries())
      .map(([model, v]) => ({
        model,
        tokens: v.tokens,
        estimatedApiUsd: Number(v.usd.toFixed(4)),
      }))
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 5);

    projects.push({
      projectKey: key,
      displayName: sanitizePublicProjectName(key),
      gitBranch,
      sessions: entry.sessions.size,
      events: entry.events,
      totalTokens: entry.total,
      inputTokens: entry.input,
      cachedInputTokens: entry.cached,
      outputTokens: entry.output,
      reasoningTokens: entry.reasoning,
      estimatedApiUsd: Number(entry.usd.toFixed(2)),
      providers: Array.from(entry.providers).sort(),
      topModels,
    });
  }

  projects.sort(
    (a, b) => b.estimatedApiUsd - a.estimatedApiUsd || b.totalTokens - a.totalTokens,
  );

  return {
    generatedAt: new Date(nowMs).toISOString(),
    days,
    sanitizedPublic,
    totalProjects: projects.length,
    totalTokens,
    totalEstimatedApiUsd: Number(totalUsd.toFixed(2)),
    projects,
  };
}

export function exportPublicProjectMarkdown(
  report: ProjectAnalyticsReport,
): string {
  const lines = [
    `# TokenScope Project Analytics (${report.days}d)`,
    "",
    `- **Projects:** ${report.totalProjects}`,
    `- **Total Tokens:** ${report.totalTokens.toLocaleString()}`,
    `- **Estimated API Equivalent:** $${report.totalEstimatedApiUsd.toFixed(2)}`,
    "",
    "| Project | Sessions | Events | Total Tokens | Est. API Eq. | Providers |",
    "|---|---|---|---|---|---|",
  ];
  for (const p of report.projects) {
    lines.push(
      `| ${p.displayName} | ${p.sessions} | ${p.events} | ${p.totalTokens.toLocaleString()} | $${p.estimatedApiUsd.toFixed(2)} | ${p.providers.join(", ")} |`,
    );
  }
  return lines.join("\n");
}
