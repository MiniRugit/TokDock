import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";
import { fetchJson } from "./http";
import { isRecord } from "./jwt";
import { listStoredKeySecrets } from "./stored-keys";
import {
  clampPercent,
  isoOrUndefined,
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const GO_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";

interface GoUsageItem {
  percent?: number;
  resetsAt?: string;
  status?: string;
}

export interface OpenCodeGoUsagePayload {
  usage?: {
    rolling?: GoUsageItem;
    weekly?: GoUsageItem;
    monthly?: GoUsageItem;
  };
}

interface OpenCodeGoAccount {
  id: string;
  label: string;
  apiKey: string;
  source: string;
}

export function parseOpenCodeGoWindows(
  payload: OpenCodeGoUsagePayload,
): UsageWindow[] {
  const definitions = [
    ["rolling", "5h rolling", "session_5h"],
    ["weekly", "Weekly", "weekly"],
    ["monthly", "Monthly", "monthly"],
  ] as const;

  const windows: UsageWindow[] = [];
  for (const [key, label, kind] of definitions) {
    const item = payload.usage?.[key];
    const percent = numberOrUndefined(item?.percent);
    if (percent === undefined) continue;
    const usedPercent = clampPercent(Math.round(percent * 10) / 10);
    windows.push({
      id: key,
      label,
      kind,
      usedPercent,
      remainingPercent: clampPercent(Math.round((100 - usedPercent) * 10) / 10),
      unit: "percent",
      resetsAt: isoOrUndefined(item?.resetsAt),
      quality: "reported",
      confidence: "high",
      source: "opencode.ai/zen/go/v1/usage",
      note:
        item?.status && item.status !== "ok"
          ? `Status: ${item.status}`
          : undefined,
    });
  }

  return windows;
}

async function readOpenCodeAuthGoKey(): Promise<string | undefined> {
  const authPath = join(homedir(), ".local", "share", "opencode", "auth.json");
  try {
    const raw = await readSmallFileNoFollow(authPath, 512 * 1024);
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return undefined;
    const goEntry = parsed["opencode-go"] ?? parsed.opencode_go;
    if (isRecord(goEntry) && typeof goEntry.key === "string" && goEntry.key.trim()) {
      return goEntry.key.trim();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function discoverOpenCodeGoAccounts(): Promise<{
  accounts: OpenCodeGoAccount[];
  errors: ProviderSnapshot[];
}> {
  const accounts: OpenCodeGoAccount[] = [];
  const seen = new Set<string>();
  const errors: ProviderSnapshot[] = [];

  const envKey = process.env.OPENCODE_GO_API_KEY?.trim();
  if (envKey) {
    const fp = createHash("sha256").update(envKey).digest("hex").slice(0, 16);
    seen.add(fp);
    accounts.push({
      id: "opencode-go-env",
      label: "OPENCODE_GO_API_KEY",
      apiKey: envKey,
      source: "env",
    });
  }

  const localKey = await readOpenCodeAuthGoKey();
  if (localKey) {
    const fp = createHash("sha256").update(localKey).digest("hex").slice(0, 16);
    if (!seen.has(fp)) {
      seen.add(fp);
      accounts.push({
        id: "opencode-go-auth",
        label: "OpenCode auth.json",
        apiKey: localKey,
        source: "opencode-auth",
      });
    }
  }

  const stored = await listStoredKeySecrets("opencode-go", "api");
  for (const item of stored.items) {
    const fp = createHash("sha256").update(item.secret).digest("hex").slice(0, 16);
    if (seen.has(fp)) continue;
    seen.add(fp);
    accounts.push({
      id: item.key.id,
      label: item.key.label,
      apiKey: item.secret,
      source: "stored",
    });
  }

  for (const err of stored.errors) {
    errors.push(
      snapshotFromError("opencode-go", new Error(err.message), {
        id: err.key.id,
        label: err.key.label,
      }),
    );
  }

  return { accounts, errors };
}

async function fetchSingleOpenCodeGo(
  account: OpenCodeGoAccount,
): Promise<ProviderSnapshot> {
  try {
    const payload = await fetchJson<OpenCodeGoUsagePayload>(GO_USAGE_URL, {
      headers: {
        Authorization: `Bearer ${account.apiKey}`,
        "User-Agent": "tokenscope/0.1",
      },
    });
    const windows = parseOpenCodeGoWindows(payload);
    return {
      provider: "opencode-go",
      category: "subscription",
      account: {
        id: account.id,
        label: account.label,
        plan: "Go",
      },
      fetchedAt: new Date().toISOString(),
      status: windows.length > 0 ? "ok" : "unavailable",
      message:
        windows.length > 0
          ? undefined
          : "OpenCode Go returned no usage windows.",
      windows,
      raw: {
        source: GO_USAGE_URL,
        credential_source: account.source,
        window_count: windows.length,
      },
    };
  } catch (error) {
    return snapshotFromError("opencode-go", error, {
      id: account.id,
      label: account.label,
    });
  }
}

export async function fetchOpenCodeGoSnapshots(): Promise<ProviderSnapshot[]> {
  const { accounts, errors } = await discoverOpenCodeGoAccounts();

  if (accounts.length === 0 && errors.length === 0) {
    return [
      notConnectedSnapshot(
        "opencode-go",
        "OpenCode Go key not found; set OPENCODE_GO_API_KEY or add an OpenCode Go key in /keys.",
      ),
    ];
  }

  const results = await Promise.all(accounts.map(fetchSingleOpenCodeGo));
  return [...results, ...errors];
}
