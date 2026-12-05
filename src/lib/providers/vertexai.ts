import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { readSmallFileNoFollow, resolveDataDir } from "@/lib/security/fs";
import { safeHttpsRequest } from "@/lib/security/outbound";
import { getSettings } from "@/lib/settings/store";
import {
  clampPercent,
  numberOrUndefined,
  ProviderError,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const execFileAsync = promisify(execFile);

interface TimeSeriesPoint {
  value?: {
    int64Value?: string;
    doubleValue?: number;
  };
}

export interface MonitoringTimeSeriesResponse {
  timeSeries?: Array<{
    metric?: {
      type?: string;
      labels?: Record<string, string>;
    };
    resource?: {
      labels?: Record<string, string>;
    };
    points?: TimeSeriesPoint[];
  }>;
}

interface GcloudProjectEntry {
  projectId?: string;
  name?: string;
}

export interface GcloudAuthAccountEntry {
  account: string;
  active: boolean;
}

export interface VertexDiagnostic {
  code: "ok" | "api_disabled" | "permission_denied" | "auth_expired" | "no_projects" | "error";
  api?: string;
  missingPermission?: string;
  account?: string;
  project?: string;
}

function pointValue(point: TimeSeriesPoint | undefined): number | undefined {
  if (!point?.value) return undefined;
  if (typeof point.value.doubleValue === "number") {
    return numberOrUndefined(point.value.doubleValue);
  }
  if (typeof point.value.int64Value === "string") {
    const parsed = Number(point.value.int64Value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function parseGcloudAuthAccounts(jsonText: string): GcloudAuthAccountEntry[] {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const accounts: GcloudAuthAccountEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as { account?: unknown; status?: unknown };
      const account = typeof rec.account === "string" ? rec.account.trim() : "";
      if (!account || seen.has(account.toLowerCase())) continue;
      seen.add(account.toLowerCase());
      accounts.push({
        account,
        active: String(rec.status ?? "").toUpperCase() === "ACTIVE",
      });
    }
    return accounts;
  } catch {
    return [];
  }
}

export function parseGcloudProjects(
  jsonText: string,
): Array<{ id: string; name?: string }> {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const projects: Array<{ id: string; name?: string }> = [];
    for (const p of parsed) {
      if (!p || typeof p !== "object") continue;
      const entry = p as GcloudProjectEntry;
      const id = typeof entry.projectId === "string" ? entry.projectId.trim() : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : undefined;
      projects.push({ id, name });
    }
    return projects;
  } catch {
    return [];
  }
}

export function parseGcloudConfigurations(
  jsonText: string,
): Map<string, Array<{ id: string; name?: string }>> {
  const map = new Map<string, Array<{ id: string; name?: string }>>();
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const cfg = item as {
        properties?: { core?: { account?: unknown; project?: unknown } };
      };
      const account =
        typeof cfg.properties?.core?.account === "string"
          ? cfg.properties.core.account.trim()
          : "";
      const project =
        typeof cfg.properties?.core?.project === "string"
          ? cfg.properties.core.project.trim()
          : "";
      if (!account || !project) continue;
      const list = map.get(account) ?? [];
      if (!list.some((p) => p.id === project)) {
        list.push({ id: project });
        map.set(account, list);
      }
    }
  } catch {
    // Ignore malformed config list
  }
  return map;
}

export function classifyVertexApiError(
  status: number,
  bodyText: string,
  projectId: string,
  account?: string,
): {
  snapshotStatus: ProviderSnapshot["status"];
  diagnostic: VertexDiagnostic;
  message: string;
} {
  let apiMessage = "";
  let reason = "";
  let service = "";

  try {
    const parsed = JSON.parse(bodyText) as {
      error?: {
        message?: string;
        status?: string;
        details?: Array<{
          reason?: string;
          metadata?: { service?: string };
        }>;
      };
    };
    apiMessage = parsed.error?.message ?? "";
    const detail = parsed.error?.details?.find((d) => d.reason || d.metadata?.service);
    reason = detail?.reason ?? "";
    service = detail?.metadata?.service ?? "";
  } catch {
    // Non-JSON error body
  }

  const combined = `${reason} ${apiMessage} ${bodyText}`;
  const isApiDisabled =
    reason === "SERVICE_DISABLED" ||
    /SERVICE_DISABLED|accessNotConfigured|has not been used in project|API is not enabled/i.test(
      combined,
    );

  if (isApiDisabled) {
    const api =
      service ||
      (/monitoring\.googleapis\.com/i.test(combined)
        ? "monitoring.googleapis.com"
        : /aiplatform\.googleapis\.com/i.test(combined)
          ? "aiplatform.googleapis.com"
          : "monitoring.googleapis.com");
    const acctFlag = account ? ` --account=${account}` : "";
    return {
      snapshotStatus: "unavailable",
      diagnostic: {
        code: "api_disabled",
        api,
        account,
        project: projectId,
      },
      message: `API ${api} disabilitata su ${projectId}${account ? ` (${account})` : ""}. Abilita con: gcloud services enable ${api} --project=${projectId}${acctFlag}`,
    };
  }

  if (status === 401 || /UNAUTHENTICATED|invalid_grant|Request had invalid authentication/i.test(combined)) {
    return {
      snapshotStatus: "auth_expired",
      diagnostic: {
        code: "auth_expired",
        account,
        project: projectId,
      },
      message: `Credenziali scadute${account ? ` per ${account}` : ""}. Esegui: gcloud auth login${account ? ` ${account}` : ""}`,
    };
  }

  if (status === 403 || /PERMISSION_DENIED|does not have/i.test(combined)) {
    return {
      snapshotStatus: "unavailable",
      diagnostic: {
        code: "permission_denied",
        missingPermission: "roles/monitoring.viewer (monitoring.timeSeries.list)",
        account,
        project: projectId,
      },
      message: `Permessi mancanti su ${projectId}${account ? ` per ${account}` : ""}: richiesto ruolo Monitoring Viewer (monitoring.timeSeries.list).`,
    };
  }

  return {
    snapshotStatus: "error",
    diagnostic: {
      code: "error",
      account,
      project: projectId,
    },
    message: `Cloud Monitoring HTTP ${status} su ${projectId}${apiMessage ? `: ${apiMessage.slice(0, 140)}` : ""}`,
  };
}

export function parseVertexQuotaSeries(
  usageRes: MonitoringTimeSeriesResponse,
  limitRes: MonitoringTimeSeriesResponse,
): UsageWindow[] {
  const limitMap = new Map<string, number>();

  for (const series of limitRes.timeSeries ?? []) {
    const quotaMetric = series.metric?.labels?.quota_metric ?? "aiplatform";
    const location = series.resource?.labels?.location ?? "global";
    const val = pointValue(series.points?.[0]);
    if (val !== undefined) {
      limitMap.set(`${quotaMetric}:${location}`, val);
    }
  }

  const windows: UsageWindow[] = [];
  const seen = new Set<string>();

  for (const series of usageRes.timeSeries ?? []) {
    const quotaMetric = series.metric?.labels?.quota_metric ?? "aiplatform";
    const location = series.resource?.labels?.location ?? "global";
    const key = `${quotaMetric}:${location}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const used = pointValue(series.points?.[0]);
    const limit = limitMap.get(key);
    if (used === undefined && limit === undefined) continue;

    const usedPercent =
      used !== undefined && limit !== undefined && limit > 0
        ? clampPercent((used / limit) * 100)
        : undefined;

    const shortMetric = quotaMetric.split("/").pop() ?? quotaMetric;
    windows.push({
      id: key,
      label: `${shortMetric} (${location})`,
      kind: "custom",
      used,
      limit,
      remaining:
        used !== undefined && limit !== undefined
          ? Math.max(0, limit - used)
          : undefined,
      usedPercent,
      remainingPercent:
        usedPercent !== undefined ? clampPercent(100 - usedPercent) : undefined,
      unit: "requests",
      quality: "reported",
      confidence: "high",
      source: "monitoring.googleapis.com",
    });

    if (windows.length >= 12) break;
  }

  return windows;
}

// Conservative Vertex AI Gemini token rates (USD per 1M tokens) for estimated
// 30-day spend visibility when GCP Billing export is not configured.
const VERTEX_MODEL_PRICING_PER_1M: Array<{
  pattern: RegExp;
  inputUsd: number;
  outputUsd: number;
}> = [
  { pattern: /gemini-2\.5-pro|gemini-3(?:\.\d+)?-pro/i, inputUsd: 1.25, outputUsd: 10.0 },
  { pattern: /gemini-2\.5-flash-lite|gemini-3(?:\.\d+)?-flash-lite/i, inputUsd: 0.1, outputUsd: 0.4 },
  { pattern: /gemini-2\.5-flash|gemini-3(?:\.\d+)?-flash/i, inputUsd: 0.3, outputUsd: 2.5 },
  { pattern: /gemini-2\.0-flash-lite/i, inputUsd: 0.075, outputUsd: 0.3 },
  { pattern: /gemini-2\.0-flash/i, inputUsd: 0.15, outputUsd: 0.6 },
];

function modelPricing(modelId: string): { inputUsd: number; outputUsd: number } {
  for (const entry of VERTEX_MODEL_PRICING_PER_1M) {
    if (entry.pattern.test(modelId)) {
      return { inputUsd: entry.inputUsd, outputUsd: entry.outputUsd };
    }
  }
  return { inputUsd: 0.15, outputUsd: 0.6 };
}

export interface VertexConsumptionSummary {
  windows: UsageWindow[];
  totalInputTokens: number;
  totalOutputTokens: number;
  totalInvocations: number;
  estimatedSpendUsd: number;
  models: string[];
}

export function parseVertexConsumptionSeries(
  tokenRes: MonitoringTimeSeriesResponse,
  invocationRes: MonitoringTimeSeriesResponse,
  monthlyBudgetUsd?: number,
): VertexConsumptionSummary {
  const byModel = new Map<
    string,
    { inputTokens: number; outputTokens: number; invocations: number }
  >();

  const ensureModel = (modelId: string) => {
    let entry = byModel.get(modelId);
    if (!entry) {
      entry = { inputTokens: 0, outputTokens: 0, invocations: 0 };
      byModel.set(modelId, entry);
    }
    return entry;
  };

  for (const series of tokenRes.timeSeries ?? []) {
    const modelId = series.resource?.labels?.model_user_id?.trim() || "gemini";
    const tokenType = series.metric?.labels?.type?.toLowerCase();
    const val = (series.points ?? []).reduce(
      (sum, pt) => sum + (pointValue(pt) ?? 0),
      0,
    );
    if (val <= 0) continue;

    const entry = ensureModel(modelId);
    if (tokenType === "output") {
      entry.outputTokens += val;
    } else {
      entry.inputTokens += val;
    }
  }

  for (const series of invocationRes.timeSeries ?? []) {
    const modelId = series.resource?.labels?.model_user_id?.trim() || "gemini";
    const val = (series.points ?? []).reduce(
      (sum, pt) => sum + (pointValue(pt) ?? 0),
      0,
    );
    if (val <= 0) continue;

    const entry = ensureModel(modelId);
    entry.invocations += val;
  }

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalInvocations = 0;
  let estimatedSpendUsd = 0;

  for (const [modelId, stats] of byModel.entries()) {
    totalInputTokens += stats.inputTokens;
    totalOutputTokens += stats.outputTokens;
    totalInvocations += stats.invocations;
    const rate = modelPricing(modelId);
    estimatedSpendUsd +=
      (stats.inputTokens / 1_000_000) * rate.inputUsd +
      (stats.outputTokens / 1_000_000) * rate.outputUsd;
  }

  estimatedSpendUsd = Math.round(estimatedSpendUsd * 10000) / 10000;
  const totalTokens = totalInputTokens + totalOutputTokens;
  const models = [...byModel.keys()].sort();
  const windows: UsageWindow[] = [];

  if (totalTokens > 0) {
    windows.push({
      id: "vertex-tokens-30d",
      label: "30d Tokens (in/out)",
      kind: "monthly",
      used: totalTokens,
      unit: "tokens",
      quality: "reported",
      confidence: "high",
      source: "monitoring.googleapis.com",
      note: `In: ${totalInputTokens.toLocaleString("en-US")} · Out: ${totalOutputTokens.toLocaleString("en-US")}${models.length > 0 ? ` · Models: ${models.join(", ")}` : ""}`,
    });
  }

  if (totalInvocations > 0) {
    windows.push({
      id: "vertex-invocations-30d",
      label: "30d Model invocations",
      kind: "monthly",
      used: totalInvocations,
      unit: "requests",
      quality: "reported",
      confidence: "high",
      source: "monitoring.googleapis.com",
    });
  }

  if (totalTokens > 0 || (monthlyBudgetUsd !== undefined && monthlyBudgetUsd > 0)) {
    const budget =
      monthlyBudgetUsd !== undefined && monthlyBudgetUsd > 0
        ? monthlyBudgetUsd
        : undefined;
    const usedPercent = budget
      ? clampPercent((estimatedSpendUsd / budget) * 100)
      : undefined;

    windows.push({
      id: "vertex-estimated-spend-30d",
      label: budget ? "30d Estimated spend vs budget" : "30d Estimated spend",
      kind: "monthly",
      used: estimatedSpendUsd,
      limit: budget,
      remaining:
        budget !== undefined
          ? Math.max(0, Math.round((budget - estimatedSpendUsd) * 10000) / 10000)
          : undefined,
      usedPercent,
      remainingPercent:
        usedPercent !== undefined ? clampPercent(100 - usedPercent) : undefined,
      unit: "usd",
      quality: "estimated",
      confidence: "medium",
      source: "monitoring.googleapis.com (estimated pricing)",
      note: budget
        ? `Local monthly credit budget: $${budget.toFixed(2)}`
        : "Estimated from Cloud Monitoring token_count; configure Vertex budget in Settings or vertex-budgets.json for credit tracking.",
    });
  }

  return {
    windows,
    totalInputTokens,
    totalOutputTokens,
    totalInvocations,
    estimatedSpendUsd,
    models,
  };
}

async function readMonthlyBudgetUsd(projectId: string): Promise<number | undefined> {
  try {
    const settings = await getSettings();
    const configured = numberOrUndefined(settings.vertexBudgets[projectId]);
    if (configured !== undefined && configured > 0) {
      return configured;
    }
  } catch {
    // Settings optional in isolated tests
  }

  const envBudget = numberOrUndefined(
    process.env.VERTEXAI_MONTHLY_BUDGET_USD
      ? Number(process.env.VERTEXAI_MONTHLY_BUDGET_USD)
      : undefined,
  );
  if (envBudget !== undefined && envBudget > 0) {
    return envBudget;
  }

  try {
    const raw = await readSmallFileNoFollow(
      join(resolveDataDir(), "vertex-budgets.json"),
      64 * 1024,
    );
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const projectBudget = numberOrUndefined(parsed[projectId]);
    if (projectBudget !== undefined && projectBudget > 0) {
      return projectBudget;
    }
    const defaultBudget = numberOrUndefined(parsed.defaultMonthlyBudgetUsd);
    if (defaultBudget !== undefined && defaultBudget > 0) {
      return defaultBudget;
    }
  } catch {
    // Optional local budget config
  }

  return undefined;
}

async function runGcloudJson(args: string[], timeout = 8_000): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("gcloud", args, {
      timeout,
      maxBuffer: 512 * 1024,
    });
    return stdout;
  } catch {
    return null;
  }
}

async function readGcloudTokenForAccount(account?: string): Promise<string> {
  const envToken = process.env.VERTEXAI_ACCESS_TOKEN?.trim();
  if (envToken && !account) return envToken;

  const candidates = account
    ? [["auth", "print-access-token", account]]
    : [
        ["auth", "print-access-token"],
        ["auth", "application-default", "print-access-token"],
      ];

  for (const args of candidates) {
    try {
      const { stdout } = await execFileAsync("gcloud", args, {
        timeout: 8_000,
        maxBuffer: 64 * 1024,
      });
      const token = stdout.trim();
      if (token) return token;
    } catch {
      // Try next token source
    }
  }

  throw new ProviderError(
    account ? "auth_expired" : "not_connected",
    account
      ? `Credenziali scadute o non disponibili per ${account}. Esegui: gcloud auth login ${account}`
      : "gcloud credentials not found; run `gcloud auth login` or `gcloud auth application-default login`.",
  );
}

async function readGcloudProjectsForAccount(
  account?: string,
  fallbackProjects: Array<{ id: string; name?: string }> = [],
): Promise<{
  projects: Array<{ id: string; name?: string }>;
  listError?: string;
}> {
  if (!account) {
    const configured =
      process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
      process.env.GCLOUD_PROJECT?.trim();
    if (configured) {
      return { projects: [{ id: configured }] };
    }
  }

  const args = [
    "projects",
    "list",
    ...(account ? [`--account=${account}`] : []),
    "--filter=lifecycleState=ACTIVE",
    "--format=json",
  ];

  let listError: string | undefined;
  const merged = new Map<string, { id: string; name?: string }>();

  try {
    const { stdout } = await execFileAsync("gcloud", args, {
      timeout: 10_000,
      maxBuffer: 512 * 1024,
    });
    for (const proj of parseGcloudProjects(stdout)) {
      merged.set(proj.id, proj);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/PERMISSION_DENIED|does not have permission|403/i.test(msg)) {
      listError = `Permesso resourcemanager.projects.list mancante per ${account ?? "account"}.`;
    }
  }

  for (const fb of fallbackProjects) {
    if (!merged.has(fb.id)) {
      merged.set(fb.id, fb);
    }
  }

  if (merged.size === 0 && !account) {
    const activeProj = await runGcloudJson(["config", "get-value", "project"], 5_000);
    const trimmed = activeProj?.trim();
    if (trimmed && trimmed !== "(unset)") {
      merged.set(trimmed, { id: trimmed });
    }
  }

  return {
    projects: [...merged.values()],
    listError,
  };
}

class GoogleApiHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly bodyText: string,
  ) {
    super(`HTTP ${status}`);
  }
}

async function googleGetJson<T>(
  url: string,
  headers: Record<string, string>,
): Promise<T> {
  const response = await safeHttpsRequest(url, {
    method: "GET",
    headers: { Accept: "application/json", ...headers },
    timeoutMs: 12_000,
  });
  if (!response.ok) {
    throw new GoogleApiHttpError(response.status, response.text);
  }
  return JSON.parse(response.text) as T;
}

async function fetchProjectQuota(
  token: string,
  project: { id: string; name?: string },
  account?: string,
): Promise<ProviderSnapshot> {
  const now = new Date();
  const start24h = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const start30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const end = now.toISOString();
  const headers = {
    Authorization: `Bearer ${token}`,
    "x-goog-user-project": project.id,
    "User-Agent": "tokenscope/0.1",
  };
  const projectDisplay = project.name ? `${project.name} (${project.id})` : project.id;
  const label = account ? `${projectDisplay} · ${account}` : projectDisplay;
  const accountId = account ? `vertex-${account}-${project.id}` : `vertex-${project.id}`;

  const makeQuotaUrl = (metricType: string) => {
    const params = new URLSearchParams({
      filter: `metric.type="${metricType}" AND resource.type="consumer_quota" AND resource.labels.service="aiplatform.googleapis.com"`,
      "interval.startTime": start24h,
      "interval.endTime": end,
      pageSize: "20",
    });
    return `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(project.id)}/timeSeries?${params.toString()}`;
  };

  const makeVertexMetricUrl = (metricType: string) => {
    const params = new URLSearchParams({
      filter: `metric.type="${metricType}"`,
      "interval.startTime": start30d,
      "interval.endTime": end,
      "aggregation.alignmentPeriod": "2592000s",
      "aggregation.perSeriesAligner": "ALIGN_SUM",
      pageSize: "50",
    });
    return `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(project.id)}/timeSeries?${params.toString()}`;
  };

  try {
    const [usageRes, limitRes, tokenRes, invocationRes, monthlyBudgetUsd, billingRes] =
      await Promise.all([
        googleGetJson<MonitoringTimeSeriesResponse>(
          makeQuotaUrl("serviceruntime.googleapis.com/quota/allocation/usage"),
          headers,
        ),
        googleGetJson<MonitoringTimeSeriesResponse>(
          makeQuotaUrl("serviceruntime.googleapis.com/quota/limit"),
          headers,
        ),
        googleGetJson<MonitoringTimeSeriesResponse>(
          makeVertexMetricUrl(
            "aiplatform.googleapis.com/publisher/online_serving/token_count",
          ),
          headers,
        ).catch(() => ({ timeSeries: [] }) as MonitoringTimeSeriesResponse),
        googleGetJson<MonitoringTimeSeriesResponse>(
          makeVertexMetricUrl(
            "aiplatform.googleapis.com/publisher/online_serving/model_invocation_count",
          ),
          headers,
        ).catch(() => ({ timeSeries: [] }) as MonitoringTimeSeriesResponse),
        readMonthlyBudgetUsd(project.id),
        googleGetJson<{ billingEnabled?: boolean }>(
          `https://cloudbilling.googleapis.com/v1/projects/${encodeURIComponent(project.id)}/billingInfo`,
          headers,
        ).catch(() => null),
      ]);

    const quotaWindows = parseVertexQuotaSeries(usageRes, limitRes);
    const consumption = parseVertexConsumptionSeries(
      tokenRes,
      invocationRes,
      monthlyBudgetUsd,
    );
    const windows = [...consumption.windows, ...quotaWindows];

    // Projects with 0 consumption in the last 30d are valid and healthy ("ok").
    if (windows.length === 0) {
      windows.push({
        id: "vertex-tokens-30d",
        label: "30d Tokens (in/out)",
        kind: "monthly",
        used: 0,
        unit: "tokens",
        quality: "reported",
        confidence: "high",
        source: "monitoring.googleapis.com",
        note: "0 Vertex AI tokens recorded in the last 30d.",
      });
    }

    const billingEnabled = billingRes?.billingEnabled;
    const plan =
      billingEnabled === true
        ? "GCP Billing"
        : billingEnabled === false
          ? "GCP Free"
          : "GCP";

    return {
      provider: "vertexai",
      category: "api_quota",
      account: {
        id: accountId,
        label,
        email: account,
        plan,
      },
      fetchedAt: new Date().toISOString(),
      status: "ok",
      windows,
      raw: {
        source: "monitoring.googleapis.com",
        gcp_account: account ?? null,
        project: project.id,
        project_name: project.name ?? null,
        models: consumption.models.join(", ") || null,
        billing_enabled: billingEnabled ?? null,
        window_count: windows.length,
        total_input_tokens_30d: consumption.totalInputTokens,
        total_output_tokens_30d: consumption.totalOutputTokens,
        total_invocations_30d: consumption.totalInvocations,
        estimated_spend_usd_30d: consumption.estimatedSpendUsd,
        monthly_budget_usd: monthlyBudgetUsd ?? null,
        diagnostic_code: "ok",
      },
    };
  } catch (error) {
    if (error instanceof GoogleApiHttpError) {
      const classified = classifyVertexApiError(
        error.status,
        error.bodyText,
        project.id,
        account,
      );
      return {
        provider: "vertexai",
        category: "api_quota",
        account: {
          id: accountId,
          label,
          email: account,
          plan: "GCP",
        },
        fetchedAt: new Date().toISOString(),
        status: classified.snapshotStatus,
        message: classified.message,
        windows: [],
        raw: {
          gcp_account: account ?? null,
          project: project.id,
          project_name: project.name ?? null,
          diagnostic_code: classified.diagnostic.code,
          diagnostic_api: classified.diagnostic.api ?? null,
          diagnostic_permission: classified.diagnostic.missingPermission ?? null,
        },
      };
    }

    return snapshotFromError("vertexai", error, {
      id: accountId,
      label,
      email: account,
    });
  }
}

export function filterVisibleProjects(
  projects: Array<{ id: string; name?: string }>,
  hiddenProjects: readonly string[],
): {
  visible: Array<{ id: string; name?: string }>;
  hiddenCount: number;
} {
  const hiddenSet = new Set(hiddenProjects.map((p) => p.trim()).filter(Boolean));
  const visible = projects.filter((p) => !hiddenSet.has(p.id));
  return {
    visible,
    hiddenCount: projects.length - visible.length,
  };
}

async function fetchAccountSnapshots(
  account: string,
  configProjects: Array<{ id: string; name?: string }>,
  hiddenProjects: readonly string[],
): Promise<{
  snapshots: ProviderSnapshot[];
  totalProjects: number;
  visibleProjects: number;
  hiddenProjects: number;
}> {
  let token: string;
  try {
    token = await readGcloudTokenForAccount(account);
  } catch (error) {
    return {
      snapshots: [
        {
          provider: "vertexai",
          category: "api_quota",
          account: {
            id: `vertex-acct-${account}`,
            label: `${account} (re-auth required)`,
            email: account,
            plan: "GCP",
          },
          fetchedAt: new Date().toISOString(),
          status: "auth_expired",
          message:
            error instanceof Error
              ? error.message
              : `Credenziali scadute per ${account}.`,
          windows: [],
          raw: {
            gcp_account: account,
            diagnostic_code: "auth_expired",
          },
        },
      ],
      totalProjects: configProjects.length,
      visibleProjects: 0,
      hiddenProjects: 0,
    };
  }

  const { projects, listError } = await readGcloudProjectsForAccount(
    account,
    configProjects,
  );

  if (projects.length === 0) {
    return {
      snapshots: [
        {
          provider: "vertexai",
          category: "api_quota",
          account: {
            id: `vertex-acct-${account}`,
            label: `${account} (no active projects)`,
            email: account,
            plan: "GCP",
          },
          fetchedAt: new Date().toISOString(),
          status: "unavailable",
          message:
            listError ??
            `Nessun progetto Google Cloud attivo trovato per ${account}.`,
          windows: [],
          raw: {
            gcp_account: account,
            diagnostic_code: listError ? "permission_denied" : "no_projects",
          },
        },
      ],
      totalProjects: 0,
      visibleProjects: 0,
      hiddenProjects: 0,
    };
  }

  const { visible, hiddenCount } = filterVisibleProjects(projects, hiddenProjects);
  if (visible.length === 0) {
    return {
      snapshots: [],
      totalProjects: projects.length,
      visibleProjects: 0,
      hiddenProjects: hiddenCount,
    };
  }

  const snapshots = await Promise.all(
    visible.map((project) => fetchProjectQuota(token, project, account)),
  );
  return {
    snapshots,
    totalProjects: projects.length,
    visibleProjects: visible.length,
    hiddenProjects: hiddenCount,
  };
}

export async function fetchVertexAiSnapshots(options: {
  includeHidden?: boolean;
  hiddenProjects?: string[];
} = {}): Promise<ProviderSnapshot[]> {
  try {
    let hiddenProjects = options.hiddenProjects;
    if (options.includeHidden) {
      hiddenProjects = [];
    } else if (!hiddenProjects) {
      try {
        const settings = await getSettings();
        hiddenProjects = settings.hiddenVertexProjects;
      } catch {
        hiddenProjects = [];
      }
    }

    const envToken = process.env.VERTEXAI_ACCESS_TOKEN?.trim();
    if (envToken) {
      const { projects } = await readGcloudProjectsForAccount();
      if (projects.length === 0) {
        return [
          notConnectedSnapshot(
            "vertexai",
            "Google Cloud project not configured; set GOOGLE_CLOUD_PROJECT or run `gcloud config set project <id>`.",
          ),
        ];
      }
      const { visible, hiddenCount } = filterVisibleProjects(projects, hiddenProjects);
      const snaps = await Promise.all(
        visible.map((project) => fetchProjectQuota(envToken, project)),
      );
      return snaps.map((s) => ({
        ...s,
        raw: {
          ...s.raw,
          vertex_total_accounts: 1,
          vertex_total_projects: projects.length,
          vertex_visible_projects: visible.length,
          vertex_hidden_projects: hiddenCount,
        },
      }));
    }

    const [authOut, configsOut] = await Promise.all([
      runGcloudJson(["auth", "list", "--format=json"], 8_000),
      runGcloudJson(["config", "configurations", "list", "--format=json"], 8_000),
    ]);

    const accounts = authOut ? parseGcloudAuthAccounts(authOut) : [];
    const configProjectsMap = configsOut
      ? parseGcloudConfigurations(configsOut)
      : new Map<string, Array<{ id: string; name?: string }>>();

    if (accounts.length > 0) {
      const results = await Promise.all(
        accounts.map((entry) =>
          fetchAccountSnapshots(
            entry.account,
            configProjectsMap.get(entry.account) ?? [],
            hiddenProjects,
          ),
        ),
      );
      const totalAccounts = accounts.length;
      const totalProjects = results.reduce((sum, r) => sum + r.totalProjects, 0);
      const visibleProjects = results.reduce((sum, r) => sum + r.visibleProjects, 0);
      const hiddenCount = results.reduce((sum, r) => sum + r.hiddenProjects, 0);
      const allSnaps = results.flatMap((r) => r.snapshots);

      if (allSnaps.length === 0 && totalProjects > 0) {
        return [
          {
            provider: "vertexai",
            category: "api_quota",
            account: {
              id: "vertex-all-hidden",
              label: "All projects hidden",
              plan: "GCP",
            },
            fetchedAt: new Date().toISOString(),
            status: "ok",
            windows: [],
            raw: {
              vertex_all_hidden: true,
              vertex_total_accounts: totalAccounts,
              vertex_total_projects: totalProjects,
              vertex_visible_projects: 0,
              vertex_hidden_projects: hiddenCount,
            },
          },
        ];
      }

      return allSnaps.map((s) => ({
        ...s,
        raw: {
          ...s.raw,
          vertex_total_accounts: totalAccounts,
          vertex_total_projects: totalProjects,
          vertex_visible_projects: visibleProjects,
          vertex_hidden_projects: hiddenCount,
        },
      }));
    }

    // Fallback to single active token / ADC if `gcloud auth list` is empty
    const token = await readGcloudTokenForAccount();
    const { projects } = await readGcloudProjectsForAccount();
    if (projects.length === 0) {
      return [
        notConnectedSnapshot(
          "vertexai",
          "Google Cloud project not configured; set GOOGLE_CLOUD_PROJECT or run `gcloud config set project <id>`.",
        ),
      ];
    }
    const { visible, hiddenCount } = filterVisibleProjects(projects, hiddenProjects);
    const snaps = await Promise.all(
      visible.map((project) => fetchProjectQuota(token, project)),
    );
    return snaps.map((s) => ({
      ...s,
      raw: {
        ...s.raw,
        vertex_total_accounts: 1,
        vertex_total_projects: projects.length,
        vertex_visible_projects: visible.length,
        vertex_hidden_projects: hiddenCount,
      },
    }));
  } catch (error) {
    if (error instanceof ProviderError && error.status === "not_connected") {
      return [notConnectedSnapshot("vertexai", error.message)];
    }
    return [snapshotFromError("vertexai", error)];
  }
}
