import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { assertRegularFileNoFollow } from "@/lib/security/fs";
import { isRecord } from "./jwt";
import {
  clampPercent,
  isoOrUndefined,
  numberOrUndefined,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

const execFileAsync = promisify(execFile);

function windsurfDbCandidates(): string[] {
  const configured = process.env.WINDSURF_STATE_DB?.trim();
  if (configured) return [configured];
  return [
    join(
      homedir(),
      "Library",
      "Application Support",
      "Windsurf",
      "User",
      "globalStorage",
      "state.vscdb",
    ),
    join(homedir(), ".config", "Windsurf", "User", "globalStorage", "state.vscdb"),
  ];
}

function tryJsonParse(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function parseWindsurfStateRows(
  rows: Array<{ key?: unknown; value?: unknown }>,
): {
  email?: string;
  plan?: string;
  windows: UsageWindow[];
} {
  let email: string | undefined;
  let plan: string | undefined;
  const windows: UsageWindow[] = [];

  for (const row of rows) {
    const key = typeof row.key === "string" ? row.key : "";
    const parsed = tryJsonParse(row.value);

    if (isRecord(parsed)) {
      if (typeof parsed.email === "string" && parsed.email.includes("@")) {
        email = parsed.email;
      }
      const userStatus = isRecord(parsed.userStatus) ? parsed.userStatus : parsed;
      const planInfo = isRecord(userStatus.planInfo) ? userStatus.planInfo : undefined;
      if (typeof planInfo?.planName === "string" && planInfo.planName.trim()) {
        plan = planInfo.planName.trim();
      } else if (typeof userStatus.planName === "string" && userStatus.planName.trim()) {
        plan = userStatus.planName.trim();
      }

      const resetsAt = isoOrUndefined(
        userStatus.planEnd ?? planInfo?.planEnd ?? userStatus.billingCycleEnd,
      );

      for (const [id, label, usedField, limitField] of [
        ["prompt-credits", "Prompt credits", "usedPromptCredits", "availablePromptCredits"],
        ["flow-credits", "Flow action credits", "usedFlowCredits", "availableFlowCredits"],
      ] as const) {
        const used = numberOrUndefined(userStatus[usedField]);
        const limit = numberOrUndefined(userStatus[limitField]);
        if (used === undefined && limit === undefined) continue;
        const usedPercent =
          used !== undefined && limit !== undefined && limit > 0
            ? clampPercent((used / limit) * 100)
            : undefined;
        windows.push({
          id,
          label,
          kind: "monthly",
          used,
          limit,
          remaining:
            used !== undefined && limit !== undefined
              ? Math.max(0, limit - used)
              : undefined,
          usedPercent,
          remainingPercent:
            usedPercent !== undefined ? clampPercent(100 - usedPercent) : undefined,
          unit: "credits",
          resetsAt,
          quality: "reported",
          confidence: "medium",
          source: `Windsurf state.vscdb (${key})`,
        });
      }
    }
  }

  return { email, plan, windows };
}

export async function fetchWindsurfSnapshot(): Promise<ProviderSnapshot> {
  for (const dbPath of windsurfDbCandidates()) {
    try {
      await assertRegularFileNoFollow(dbPath);
      const { stdout } = await execFileAsync(
        "sqlite3",
        [
          "-readonly",
          "-json",
          dbPath,
          "SELECT key, value FROM ItemTable WHERE key LIKE '%windsurf%' OR key LIKE '%codeium%' LIMIT 50",
        ],
        { timeout: 5_000, maxBuffer: 1024 * 1024 },
      );

      const rows = stdout.trim() ? (JSON.parse(stdout) as unknown) : [];
      if (!Array.isArray(rows) || rows.length === 0) {
        continue;
      }

      const parsed = parseWindsurfStateRows(
        rows as Array<{ key?: unknown; value?: unknown }>,
      );

      return {
        provider: "windsurf",
        category: "subscription",
        account: {
          id: "windsurf-local",
          label: "Windsurf",
          email: parsed.email,
          plan: parsed.plan,
        },
        fetchedAt: new Date().toISOString(),
        status: parsed.windows.length > 0 ? "ok" : "unavailable",
        message:
          parsed.windows.length > 0
            ? undefined
            : "Windsurf local state found, but no quota metrics are exposed without browser session cookies.",
        windows: parsed.windows,
        raw: {
          source: "Windsurf state.vscdb",
          rows_found: rows.length,
          plan: parsed.plan ?? null,
        },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/ENOENT|no such file|unable to open/i.test(msg)) {
        continue;
      }
      return snapshotFromError("windsurf", error);
    }
  }

  return notConnectedSnapshot(
    "windsurf",
    "Windsurf local state database not found; open Windsurf once on this Mac.",
  );
}

export async function fetchWindsurfSnapshots(): Promise<ProviderSnapshot[]> {
  return [await fetchWindsurfSnapshot()];
}
