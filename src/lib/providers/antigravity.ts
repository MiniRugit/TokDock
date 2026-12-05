import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { promisify } from "node:util";

import { refreshAntigravityToken } from "@/lib/auth/antigravity-oauth";
import {
  listOAuthAccountSecrets,
  type OAuthAccountSecret,
} from "@/lib/auth/oauth-accounts";
import {
  readAllAntigravityCredentials,
  type AntigravityCredentials,
} from "./credentials/antigravity";
import { fetchJson } from "./http";
import { isRecord } from "./jwt";
import {
  clampPercent,
  isoOrUndefined,
  numberOrUndefined,
  ProviderError,
  type ProviderSnapshot,
  type UsageWindow,
  type UsageWindowKind,
} from "./types";
import { snapshotFromError } from "./utils";

const execFileAsync = promisify(execFile);
const ENDPOINTS = [
  "https://daily-cloudcode-pa.googleapis.com",
  "https://cloudcode-pa.googleapis.com",
];
const LOAD_PATH = "/v1internal:loadCodeAssist";
const SUMMARY_PATH = "/v1internal:retrieveUserQuotaSummary";
const USER_AGENT = "TokenScope/0.1.0 antigravity/cli/1.3.6";
const CLI_CACHE_MS = 5 * 60 * 1000;

interface LoadResponse {
  cloudaicompanionProject?: string | { id?: string } | null;
  currentTier?: { id?: string; name?: string } | string | null;
  paidTier?: { id?: string; name?: string } | string | null;
}

interface SummaryResponse {
  groups?: unknown;
}

let cliCache: { expiresAt: number; snapshot: ProviderSnapshot } | undefined;

function headers(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    "User-Agent": USER_AGENT,
  };
}

function projectId(load: LoadResponse): string | undefined {
  const project = load.cloudaicompanionProject;

  if (typeof project === "string" && project.trim()) {
    return project.trim();
  }

  if (isRecord(project) && typeof project.id === "string" && project.id.trim()) {
    return project.id.trim();
  }

  return undefined;
}

function canonicalTierName(raw: string): string {
  const normalized = raw.trim().toLowerCase().replace(/_/g, "-");
  if (normalized === "free" || normalized === "free-tier" || normalized === "legacy" || normalized === "legacy-tier") {
    return "Free";
  }
  if (normalized === "google ai pro" || normalized === "ai pro" || normalized === "pro" || normalized === "standard" || normalized === "standard-tier") {
    return "Google AI Pro";
  }
  if (normalized === "google ai ultra" || normalized === "ai ultra" || normalized === "ultra" || normalized === "premium" || normalized === "premium-tier") {
    return "Google AI Ultra";
  }
  return raw.trim();
}

function tierName(load: LoadResponse): string | undefined {
  for (const tier of [load.paidTier, load.currentTier]) {
    if (typeof tier === "string" && tier.trim() && tier.trim().toLowerCase() !== "antigravity") {
      return canonicalTierName(tier);
    }
    if (isRecord(tier)) {
      const name = typeof tier.name === "string" ? tier.name : undefined;
      const id = typeof tier.id === "string" ? tier.id : undefined;
      const candidate = name?.trim() || id?.trim();
      if (candidate && candidate.toLowerCase() !== "antigravity") {
        return canonicalTierName(candidate);
      }
    }
  }

  return undefined;
}

function bucketKind(window: unknown, label: string): UsageWindowKind {
  const value = typeof window === "string" ? window.toLowerCase() : "";

  if (value === "weekly" || /week/i.test(label)) {
    return "weekly";
  }

  if (value === "5h" || /5.?hour|five.?hour/i.test(label)) {
    return "session_5h";
  }

  return "custom";
}

function bucketWindow(
  groupName: string,
  bucket: Record<string, unknown>,
  source: string,
): UsageWindow | undefined {
  const explicitRemaining = numberOrUndefined(
    bucket.remainingFraction ?? bucket.remaining_fraction,
  );
  const resetValue = bucket.resetTime ?? bucket.reset_time;
  const resetsAt = isoOrUndefined(resetValue);
  const hasBucketSignal =
    typeof bucket.bucketId === "string" ||
    typeof bucket.id === "string" ||
    typeof bucket.window === "string" ||
    resetsAt !== undefined;

  // Proto3 JSON omits 0.0 float values; if a bucket has identifying/reset
  // fields but omits remainingFraction, treat it as 0 remaining (100% used).
  const remaining =
    explicitRemaining !== undefined
      ? explicitRemaining
      : hasBucketSignal
        ? 0
        : undefined;

  if (remaining === undefined) {
    return undefined;
  }

  const displayName =
    (typeof bucket.displayName === "string" && bucket.displayName.trim()) ||
    (typeof bucket.display_name === "string" && bucket.display_name.trim()) ||
    (typeof bucket.window === "string" && bucket.window.trim()) ||
    "Quota";
  const usedPercent = clampPercent(Math.round((1 - remaining) * 1000) / 10);
  const kind = bucketKind(bucket.window, displayName);
  const id =
    (typeof bucket.bucketId === "string" && bucket.bucketId.trim()) ||
    (typeof bucket.id === "string" && bucket.id.trim()) ||
    `${groupName}-${displayName}`;

  return {
    id,
    label: groupName ? `${groupName} · ${displayName}` : displayName,
    kind,
    usedPercent,
    remainingPercent: clampPercent(Math.round(remaining * 1000) / 10),
    unit: "percent",
    resetsAt,
    quality: "reported",
    confidence: "high",
    source,
  };
}

function windowsFromGroups(
  groups: unknown,
  source: string,
): UsageWindow[] {
  if (!Array.isArray(groups)) {
    return [];
  }

  const windows: UsageWindow[] = [];

  for (const group of groups) {
    if (!isRecord(group) || !Array.isArray(group.buckets)) {
      continue;
    }

    const groupName =
      (typeof group.displayName === "string" && group.displayName.trim()) ||
      (typeof group.display_name === "string" && group.display_name.trim()) ||
      (typeof group.name === "string" && group.name.trim()) ||
      "Models";

    for (const bucket of group.buckets) {
      if (!isRecord(bucket)) {
        continue;
      }

      const window = bucketWindow(groupName, bucket, source);

      if (window) {
        windows.push(window);
      }
    }
  }

  return windows;
}

function snapshot(
  windows: UsageWindow[],
  options: {
    accountId: string;
    label: string;
    plan?: string;
    source: string;
    raw: ProviderSnapshot["raw"];
  },
): ProviderSnapshot {
  const base = {
    provider: "antigravity" as const,
    account: {
      id: options.accountId,
      label: options.label,
      plan: options.plan,
    },
    fetchedAt: new Date().toISOString(),
    windows,
    raw: options.raw,
  };

  if (windows.length === 0) {
    return {
      ...base,
      status: "unavailable",
      message: "Antigravity returned no quota windows.",
    };
  }

  return { ...base, status: "ok" };
}

export function parseAntigravityQuotaSummary(
  summary: SummaryResponse,
  load: LoadResponse | undefined,
  options: {
    accountId: string;
    label: string;
    email?: string;
    source: string;
    credentialSource: string;
    endpoint?: string;
    project?: string;
    tokenPath?: string | null;
  },
): ProviderSnapshot {
  const windows = windowsFromGroups(summary.groups, options.source);
  const plan = load ? tierName(load) : undefined;
  const base = {
    provider: "antigravity" as const,
    account: {
      id: options.accountId,
      label: options.label,
      email: options.email,
      plan,
    },
    fetchedAt: new Date().toISOString(),
    windows,
    raw: {
      source: options.source,
      credential_source: options.credentialSource,
      token_path: options.tokenPath ?? null,
      endpoint: options.endpoint ?? null,
      project_id: options.project ?? null,
      plan: plan ?? null,
      window_count: windows.length,
    },
  };

  if (windows.length === 0) {
    return {
      ...base,
      status: "unavailable",
      message: "Antigravity returned no quota windows.",
    };
  }

  return { ...base, status: "ok" };
}

async function fetchQuotaWithToken(
  accessToken: string,
  options: {
    accountId: string;
    label: string;
    email?: string;
    credentialSource: string;
    tokenPath?: string | null;
  },
): Promise<ProviderSnapshot> {
  const loadBody = JSON.stringify({
    metadata: {
      ideType: "ANTIGRAVITY",
      platform: "PLATFORM_UNSPECIFIED",
      pluginType: "GEMINI",
    },
  });
  let lastError: unknown;

  for (const endpoint of ENDPOINTS) {
    try {
      const [summaryResult, loadResult] = await Promise.allSettled([
        fetchJson<SummaryResponse>(`${endpoint}${SUMMARY_PATH}`, {
          method: "POST",
          headers: headers(accessToken),
          body: "{}",
        }),
        fetchJson<LoadResponse>(`${endpoint}${LOAD_PATH}`, {
          method: "POST",
          headers: headers(accessToken),
          body: loadBody,
        }),
      ]);

      if (summaryResult.status === "fulfilled") {
        const load =
          loadResult.status === "fulfilled" ? loadResult.value : undefined;
        return parseAntigravityQuotaSummary(summaryResult.value, load, {
          ...options,
          source: "Antigravity Cloud Code",
          endpoint,
          project: load ? projectId(load) : undefined,
        });
      }

      const err = summaryResult.reason;
      if (err instanceof ProviderError && err.status === "auth_expired") {
        throw err;
      }

      if (loadResult.status === "fulfilled") {
        const project = projectId(loadResult.value);
        if (project) {
          const summary = await fetchJson<SummaryResponse>(
            `${endpoint}${SUMMARY_PATH}`,
            {
              method: "POST",
              headers: headers(accessToken),
              body: JSON.stringify({ project }),
            },
          );
          return parseAntigravityQuotaSummary(summary, loadResult.value, {
            ...options,
            source: "Antigravity Cloud Code",
            endpoint,
            project,
          });
        }
      }

      lastError = err;
    } catch (error) {
      if (error instanceof ProviderError && error.status === "auth_expired") {
        throw error;
      }
      lastError = error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new ProviderError("unavailable", "Antigravity quota endpoints failed.");
}

async function fetchAntigravityOAuthAccount(
  account: OAuthAccountSecret,
): Promise<ProviderSnapshot> {
  let accessToken = await refreshAntigravityToken(account, false);
  try {
    return await fetchQuotaWithToken(accessToken, {
      accountId: `antigravity-oauth-${account.id}`,
      label: account.label,
      email: account.email,
      credentialSource: "oauth-keychain",
    });
  } catch (error) {
    if (
      error instanceof ProviderError &&
      error.status === "auth_expired" &&
      account.refreshToken
    ) {
      accessToken = await refreshAntigravityToken(account, true);
      return fetchQuotaWithToken(accessToken, {
        accountId: `antigravity-oauth-${account.id}`,
        label: account.label,
        email: account.email,
        credentialSource: "oauth-keychain",
      });
    }
    throw error;
  }
}

async function fetchAntigravityAccount(
  credentials: AntigravityCredentials,
): Promise<ProviderSnapshot> {
  if (!credentials.accessToken) {
    throw new ProviderError(
      "auth_expired",
      "Antigravity access token is missing; open Antigravity or run agy to refresh it.",
    );
  }

  if (
    credentials.expiresAt &&
    Date.parse(credentials.expiresAt) <= Date.now()
  ) {
    throw new ProviderError(
      "auth_expired",
      "Antigravity token expired; open Antigravity or run agy to refresh it.",
    );
  }

  return fetchQuotaWithToken(credentials.accessToken, {
    accountId: credentials.id,
    label: credentials.label,
    credentialSource: credentials.source,
    tokenPath: credentials.path ?? null,
  });
}

function versionAtLeast(value: string, minimum: string): boolean {
  const left = value.split(".").map((part) => Number.parseInt(part, 10));
  const right = minimum.split(".").map((part) => Number.parseInt(part, 10));

  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = Number.isFinite(left[index]) ? left[index] : 0;
    const b = Number.isFinite(right[index]) ? right[index] : 0;
    if (a !== b) {
      return a > b;
    }
  }

  return true;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseAgyJson(value: unknown): ProviderSnapshot | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const command = isRecord(value.command) ? value.command : undefined;
  const data = isRecord(command?.data)
    ? command.data
    : isRecord(value.data)
      ? value.data
      : value;
  const groups = Array.isArray(data.groups) ? data.groups : undefined;

  if (!groups) {
    return undefined;
  }

  const windows = windowsFromGroups(groups, "agy /quota");
  const account = text(data.account) ?? text(value.account) ?? "Antigravity CLI";
  const tier = text(data.tier) ?? text(value.tier);

  return snapshot(windows, {
    accountId: "antigravity-cli",
    label: account,
    plan: tier,
    source: "agy /quota",
    raw: {
      source: "agy /quota",
      credential_source: "agy",
      account,
      plan: tier ?? null,
      window_count: windows.length,
    },
  });
}

function parseAgyText(output: string): ProviderSnapshot {
  const windows: UsageWindow[] = [];

  for (const line of output.split(/\r?\n/)) {
    const parts = line.split("\t").map((part) => part.trim());

    if (parts.length < 3) {
      continue;
    }

    const [group, label, percentText, resetText] = parts;
    const match = /^(\d+(?:\.\d+)?)%\s+remaining$/i.exec(percentText);

    if (!match) {
      continue;
    }

    const remaining = Number(match[1]);

    if (!Number.isFinite(remaining)) {
      continue;
    }

    const usedPercent = clampPercent(100 - remaining);
    windows.push({
      id: `${group}-${label}`,
      label: `${group} · ${label}`,
      kind: bucketKind(undefined, label),
      usedPercent,
      remainingPercent: clampPercent(remaining),
      unit: "percent",
      resetsAt: isoOrUndefined(resetText),
      quality: "reported",
      confidence: "high",
      source: "agy /quota",
    });
  }

  return snapshot(windows, {
    accountId: "antigravity-cli",
    label: "Antigravity CLI",
    source: "agy /quota",
    raw: {
      source: "agy /quota",
      credential_source: "agy",
      window_count: windows.length,
    },
  });
}

async function fetchAntigravityCli(): Promise<ProviderSnapshot | undefined> {
  if (cliCache && cliCache.expiresAt > Date.now()) {
    return cliCache.snapshot;
  }

  let versionOutput: string;

  try {
    const result = await execFileAsync("agy", ["--version"], {
      timeout: 5_000,
      maxBuffer: 1024 * 1024,
    });
    versionOutput = result.stdout.trim();
  } catch {
    return undefined;
  }

  const version = /\d+\.\d+\.\d+/.exec(versionOutput)?.[0];

  if (!version || !versionAtLeast(version, "1.1.11")) {
    return undefined;
  }

  let snapshotResult: ProviderSnapshot | undefined;

  try {
    const result = await execFileAsync(
      "agy",
      ["-p", "/quota", "--output-format", "json"],
      { timeout: 25_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const parsed: unknown = JSON.parse(result.stdout);
    snapshotResult = parseAgyJson(parsed);
  } catch {
    snapshotResult = undefined;
  }

  if (!snapshotResult || snapshotResult.windows.length === 0) {
    try {
      const result = await execFileAsync("agy", ["-p", "/quota"], {
        timeout: 25_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      snapshotResult = parseAgyText(result.stdout);
    } catch {
      snapshotResult = undefined;
    }
  }

  if (snapshotResult && snapshotResult.status === "ok") {
    cliCache = {
      expiresAt: Date.now() + CLI_CACHE_MS,
      snapshot: snapshotResult,
    };
  }

  return snapshotResult;
}

function postLocalLanguageServerJson(
  port: number,
  path: string,
  csrfToken: string,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      metadata: { ideName: "antigravity", extensionName: "antigravity" },
    });
    const req = httpsRequest(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method: "POST",
        // Local-only Antigravity desktop language_server uses an ephemeral self-signed cert on 127.0.0.1.
        // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
        rejectUnauthorized: false,
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "X-Codeium-Csrf-Token": csrfToken,
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > 2 * 1024 * 1024) {
            req.destroy();
            reject(new Error("Language server response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
            reject(new Error(`HTTP ${res.statusCode ?? 0}`));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error("Invalid language server JSON"));
          }
        });
      },
    );
    req.setTimeout(4_000, () => {
      req.destroy(new Error("Timed out"));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

export function parseLanguageServerStatus(
  payload: unknown,
): ProviderSnapshot | undefined {
  if (!isRecord(payload)) return undefined;
  const userStatus = isRecord(payload.userStatus) ? payload.userStatus : payload;
  const email = text(userStatus.email);
  const name = text(userStatus.name);
  const planInfo = isRecord(userStatus.planStatus) && isRecord(userStatus.planStatus.planInfo)
    ? userStatus.planStatus.planInfo
    : undefined;
  const plan = text(planInfo?.planName) ?? text(planInfo?.teamsTier);

  const modelData = isRecord(userStatus.cascadeModelConfigData)
    ? userStatus.cascadeModelConfigData
    : undefined;
  const configs = Array.isArray(modelData?.clientModelConfigs)
    ? modelData.clientModelConfigs
    : [];

  const windows: UsageWindow[] = [];
  for (const cfg of configs) {
    if (!isRecord(cfg)) continue;
    const label = text(cfg.label) ?? text(cfg.modelOrAlias);
    const quota = isRecord(cfg.quotaInfo) ? cfg.quotaInfo : undefined;
    const remaining = numberOrUndefined(quota?.remainingFraction);
    if (!label || remaining === undefined) continue;
    const usedPercent = clampPercent((1 - remaining) * 100);
    windows.push({
      id: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      label,
      kind: bucketKind(undefined, label),
      usedPercent,
      remainingPercent: clampPercent(remaining * 100),
      unit: "percent",
      resetsAt: isoOrUndefined(quota?.resetTime),
      quality: "reported",
      confidence: "high",
      source: "Antigravity Desktop",
    });
  }

  if (windows.length === 0 && !email) return undefined;

  return snapshot(windows, {
    accountId: email ? `antigravity-${email}` : "antigravity-desktop",
    label: email ?? name ?? "Antigravity Desktop",
    plan,
    source: "Antigravity Desktop",
    raw: {
      source: "Antigravity Desktop language_server",
      email: email ?? null,
      plan: plan ?? null,
      window_count: windows.length,
    },
  });
}

async function fetchAntigravityDesktop(): Promise<ProviderSnapshot | undefined> {
  if (process.platform !== "darwin" && process.platform !== "linux") {
    return undefined;
  }

  let psOut: string;
  try {
    const res = await execFileAsync("ps", ["-axo", "pid,args"], {
      timeout: 3_000,
      maxBuffer: 1024 * 1024,
    });
    psOut = res.stdout;
  } catch {
    return undefined;
  }

  for (const line of psOut.split(/\r?\n/)) {
    if (!/antigravity/i.test(line) || !/language_server/i.test(line)) {
      continue;
    }
    const pidMatch = /^\s*(\d+)\s+/.exec(line);
    const csrfMatch = /--csrf_token(?:=|\s+)([^\s]+)/.exec(line);
    if (!pidMatch || !csrfMatch) continue;

    const pid = pidMatch[1];
    const csrfToken = csrfMatch[1];

    let lsofOut: string;
    try {
      const res = await execFileAsync(
        "lsof",
        ["-nP", "-a", "-p", pid, "-iTCP", "-sTCP:LISTEN"],
        { timeout: 3_000, maxBuffer: 512 * 1024 },
      );
      lsofOut = res.stdout;
    } catch {
      continue;
    }

    const ports: number[] = [];
    for (const lsofLine of lsofOut.split(/\r?\n/)) {
      const portMatch = /(?:127\.0\.0\.1|localhost|\*):(\d+)\s+\(LISTEN\)/i.exec(
        lsofLine,
      );
      if (portMatch) {
        const port = Number(portMatch[1]);
        if (Number.isInteger(port) && port > 0) ports.push(port);
      }
    }

    for (const port of ports) {
      try {
        const payload = await postLocalLanguageServerJson(
          port,
          "/exa.language_server_pb.LanguageServerService/GetUserStatus",
          csrfToken,
        );
        const parsed = parseLanguageServerStatus(payload);
        if (parsed && parsed.status === "ok") {
          return parsed;
        }
      } catch {
        // Try next port
      }
    }
  }

  return undefined;
}

export async function fetchAntigravitySnapshots(): Promise<ProviderSnapshot[]> {
  const results: ProviderSnapshot[] = [];
  const seenEmails = new Set<string>();
  const seenTokens = new Set<string>();

  const [oauthAccounts, credentialsList, desktop] = await Promise.all([
    listOAuthAccountSecrets("antigravity").catch(() => [] as OAuthAccountSecret[]),
    readAllAntigravityCredentials(),
    fetchAntigravityDesktop(),
  ]);

  if (oauthAccounts.length > 0) {
    const oauthSettled = await Promise.all(
      oauthAccounts.map(async (account) => {
        if (account.email) seenEmails.add(account.email.toLowerCase());
        seenTokens.add(
          createHash("sha256").update(account.accessToken).digest("hex").slice(0, 16),
        );
        try {
          return await fetchAntigravityOAuthAccount(account);
        } catch (error) {
          return snapshotFromError("antigravity", error, {
            id: `antigravity-oauth-${account.id}`,
            label: account.label,
            email: account.email,
          });
        }
      }),
    );
    results.push(...oauthSettled);
  }

  if (desktop) {
    const desktopEmail = desktop.account.email?.toLowerCase() ?? desktop.account.label.toLowerCase();
    if (!seenEmails.has(desktopEmail)) {
      seenEmails.add(desktopEmail);
      results.push(desktop);
    }
  }

  if (credentialsList.length > 0) {
    const filteredCreds = credentialsList.filter((cred) => {
      const labelKey = cred.label.toLowerCase();
      if (seenEmails.has(labelKey)) return false;
      if (cred.accessToken) {
        const fp = createHash("sha256").update(cred.accessToken).digest("hex").slice(0, 16);
        if (seenTokens.has(fp)) return false;
      }
      return true;
    });

    if (filteredCreds.length > 0) {
      const settled = await Promise.all(
        filteredCreds.map(async (cred) => {
          try {
            return await fetchAntigravityAccount(cred);
          } catch (error) {
            return snapshotFromError("antigravity", error, {
              id: cred.id,
              label: cred.label,
            });
          }
        }),
      );
      results.push(...settled);
    }
  }

  if (results.length > 0) {
    return results;
  }

  const cli = await fetchAntigravityCli();
  if (cli) {
    return [cli];
  }

  return [
    snapshotFromError(
      "antigravity",
      new ProviderError(
        "not_connected",
        "Antigravity credentials not found; run `npx tsx scripts/connect-antigravity.ts` to connect your accounts.",
      ),
    ),
  ];
}
