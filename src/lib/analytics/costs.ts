import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ProviderId, ProviderSnapshot } from "@/lib/providers/types";
import { assertRegularFileNoFollow } from "@/lib/security/fs";

const execFileAsync = promisify(execFile);

export interface CostBreakdownEntry {
  key: string;
  label: string;
  provider: ProviderId;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  spendUsd: number;
  quality: "reported" | "estimated";
}

export interface CostAggregationResult {
  byProject: CostBreakdownEntry[];
  byModel: CostBreakdownEntry[];
  totalSpendUsd: number;
  totalTokens: number;
}

async function readOpenCodeLocalModels(): Promise<
  Array<{ model: string; project: string; tokens: number; costUsd: number }>
> {
  const dbPath = join(homedir(), ".local", "share", "opencode", "opencode.db");
  try {
    await assertRegularFileNoFollow(dbPath);
    const sql = `
      SELECT
        COALESCE(json_extract(m.data, '$.modelID'), 'unknown') AS model,
        COALESCE(s.directory, 'opencode-local') AS project,
        COALESCE(SUM(json_extract(p.data, '$.tokens.input') + json_extract(p.data, '$.tokens.output')), 0) AS tokens,
        COALESCE(SUM(json_extract(p.data, '$.cost')), 0) AS cost_usd
      FROM part p
      LEFT JOIN message m ON m.id = p.message_id
      LEFT JOIN session s ON s.id = p.session_id
      WHERE json_extract(p.data, '$.type') = 'step-finish'
      GROUP BY model, project
      ORDER BY tokens DESC
      LIMIT 40;
    `;
    const { stdout } = await execFileAsync("sqlite3", ["-json", dbPath, sql], {
      timeout: 4_000,
      maxBuffer: 1024 * 1024,
    });
    const rows = (stdout.trim() ? JSON.parse(stdout) : []) as Array<{
      model?: string;
      project?: string;
      tokens?: number;
      cost_usd?: number;
    }>;
    return rows
      .filter((r) => (r.tokens ?? 0) > 0 || (r.cost_usd ?? 0) > 0)
      .map((r) => ({
        model: r.model || "unknown",
        project: r.project || "opencode-local",
        tokens: Number(r.tokens ?? 0),
        costUsd: Number(r.cost_usd ?? 0),
      }));
  } catch {
    return [];
  }
}

export async function aggregateCostsByProjectAndModel(
  snapshots: ProviderSnapshot[],
): Promise<CostAggregationResult> {
  const projectMap = new Map<string, CostBreakdownEntry>();
  const modelMap = new Map<string, CostBreakdownEntry>();

  const addEntry = (
    map: Map<string, CostBreakdownEntry>,
    item: CostBreakdownEntry,
  ) => {
    const existing = map.get(item.key);
    if (existing) {
      existing.inputTokens += item.inputTokens;
      existing.outputTokens += item.outputTokens;
      existing.totalTokens += item.totalTokens;
      existing.spendUsd =
        Math.round((existing.spendUsd + item.spendUsd) * 10000) / 10000;
    } else {
      map.set(item.key, { ...item });
    }
  };

  for (const snap of snapshots) {
    if (snap.status !== "ok") continue;

    if (snap.provider === "vertexai") {
      const inTok = Number(snap.raw.total_input_tokens_30d ?? 0);
      const outTok = Number(snap.raw.total_output_tokens_30d ?? 0);
      const spend = Number(snap.raw.estimated_spend_usd_30d ?? 0);
      if (inTok + outTok > 0 || spend > 0) {
        addEntry(projectMap, {
          key: `vertexai:${snap.account.id}`,
          label: snap.account.label,
          provider: "vertexai",
          inputTokens: inTok,
          outputTokens: outTok,
          totalTokens: inTok + outTok,
          spendUsd: spend,
          quality: "estimated",
        });
      }

      const tokenNote = snap.windows.find((w) => w.id === "vertex-tokens-30d")?.note;
      const modelsMatch = tokenNote?.match(/Models:\s*(.+)$/);
      if (modelsMatch?.[1]) {
        const modelNames = modelsMatch[1]
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean);
        const share = modelNames.length > 0 ? 1 / modelNames.length : 1;
        for (const modelName of modelNames) {
          addEntry(modelMap, {
            key: `vertexai:${modelName}`,
            label: modelName,
            provider: "vertexai",
            inputTokens: Math.round(inTok * share),
            outputTokens: Math.round(outTok * share),
            totalTokens: Math.round((inTok + outTok) * share),
            spendUsd: Math.round(spend * share * 10000) / 10000,
            quality: "estimated",
          });
        }
      }
      continue;
    }

    for (const w of snap.windows) {
      if (w.unit === "usd" && w.used !== undefined && w.used > 0) {
        addEntry(projectMap, {
          key: `${snap.provider}:${snap.account.id}`,
          label: `${snap.provider} · ${snap.account.label}`,
          provider: snap.provider,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          spendUsd: w.used,
          quality: w.quality === "estimated" ? "estimated" : "reported",
        });
      }
    }
  }

  const opencodeRows = await readOpenCodeLocalModels();
  for (const row of opencodeRows) {
    addEntry(projectMap, {
      key: `opencode:${row.project}`,
      label: row.project,
      provider: "opencode",
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: row.tokens,
      spendUsd: Math.round(row.costUsd * 10000) / 10000,
      quality: "reported",
    });
    addEntry(modelMap, {
      key: `opencode:${row.model}`,
      label: row.model,
      provider: "opencode",
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: row.tokens,
      spendUsd: Math.round(row.costUsd * 10000) / 10000,
      quality: "reported",
    });
  }

  const byProject = [...projectMap.values()].sort(
    (a, b) => b.spendUsd - a.spendUsd || b.totalTokens - a.totalTokens,
  );
  const byModel = [...modelMap.values()].sort(
    (a, b) => b.totalTokens - a.totalTokens || b.spendUsd - a.spendUsd,
  );

  const totalSpendUsd =
    Math.round(byProject.reduce((sum, x) => sum + x.spendUsd, 0) * 10000) / 10000;
  const totalTokens = byProject.reduce((sum, x) => sum + x.totalTokens, 0);

  return { byProject, byModel, totalSpendUsd, totalTokens };
}
