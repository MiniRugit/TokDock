import { computeProjectAnalytics } from "@/lib/analytics/projects";
import { ensureSharedSqliteDb, runSqlite } from "@/lib/db/sqlite";
import { getSettings, type TokenScopeSettings } from "@/lib/settings/store";
import { computeRoiReport } from "@/lib/subscriptions/roi";

export type BudgetPreset = TokenScopeSettings["budgetMode"]["preset"];

export const BUDGET_PRESET_USD: Record<Exclude<BudgetPreset, "custom">, number> = {
  strict_zero: 0,
  zero_additional_cost: 0,
  eur_10: 10.8,
  eur_20: 21.6,
  eur_50: 54.0,
};

export interface BudgetEvaluation {
  preset: BudgetPreset;
  monthlyCapUsd: number;
  strictZeroCostGuard: boolean;
  zeroAdditionalCostGuard: boolean;
  /** Paid subscription spend (USD). */
  subscriptionSpendUsd: number;
  /** Actual pay-as-you-go / overage API spend (USD). */
  actualApiSpendUsd: number;
  /** Theoretical API-equivalent value of all consumed tokens (USD). */
  theoreticalApiValueUsd: number;
  /** Backward-compatible combined real spend (subscriptionSpendUsd + actualApiSpendUsd). */
  realSpendUsd: number;
  /** Backward-compatible alias for theoreticalApiValueUsd. */
  estimatedApiEquivalentUsd: number;
  remainingCapUsd: number;
  exceeded: boolean;
  warnings: string[];
  projectAlerts: Array<{
    project: string;
    capUsd: number;
    estimatedApiUsd: number;
    exceeded: boolean;
  }>;
}

async function queryRecordedActualApiSpendUsd(): Promise<number> {
  try {
    const dbPath = await ensureSharedSqliteDb();
    const out = await runSqlite(
      dbPath,
      `SELECT COALESCE(SUM(estimated_cost_usd), 0) as usd
       FROM agent_task_budgets
       WHERE decision != 'deny_budget' AND status != 'paused_budget';`,
      true,
    );
    const rows = (out.trim() ? JSON.parse(out) : []) as Array<{ usd?: number }>;
    return Number(Number(rows[0]?.usd ?? 0).toFixed(4));
  } catch {
    return 0;
  }
}

export async function evaluateBudgetStatus(): Promise<BudgetEvaluation> {
  const [settings, roi, projects, actualApiSpendUsd] = await Promise.all([
    getSettings(),
    computeRoiReport({ range: "month", privacyMode: settingsPrivacyFallback() }),
    computeProjectAnalytics({ days: 30 }),
    queryRecordedActualApiSpendUsd(),
  ]);

  const bm = settings.budgetMode;
  const zeroAdditionalCostGuard =
    Boolean(bm.zeroAdditionalCostGuard) || bm.preset === "zero_additional_cost";
  const subscriptionSpendUsd = Number(roi.summary.realSpendUsd.toFixed(4));
  const theoreticalApiValueUsd = Number(roi.summary.estimatedApiEquivalentUsd.toFixed(4));
  const realSpendUsd = Number((subscriptionSpendUsd + actualApiSpendUsd).toFixed(4));

  const warnings: string[] = [];
  const exceeded = bm.strictZeroCostGuard
    ? realSpendUsd > 0
    : zeroAdditionalCostGuard
      ? actualApiSpendUsd > 0
      : bm.monthlyCapUsd > 0 && realSpendUsd > bm.monthlyCapUsd;

  if (bm.strictZeroCostGuard && realSpendUsd > 0) {
    warnings.push(
      `Strict Zero Cost guard is enabled, but $${realSpendUsd.toFixed(2)} in real spend is recorded.`,
    );
  } else if (zeroAdditionalCostGuard && actualApiSpendUsd > 0) {
    warnings.push(
      `Zero Additional Cost guard is enabled, but $${actualApiSpendUsd.toFixed(4)} in additional API spend is recorded.`,
    );
  } else if (exceeded) {
    warnings.push(
      `Monthly spend ($${realSpendUsd.toFixed(2)}) exceeded cap ($${bm.monthlyCapUsd.toFixed(2)}).`,
    );
  }

  const projectAlerts: BudgetEvaluation["projectAlerts"] = [];
  for (const [projName, capUsd] of Object.entries(bm.perProjectCaps)) {
    const match = projects.projects.find(
      (p) => p.projectKey === projName || p.displayName === projName,
    );
    const est = match?.estimatedApiUsd ?? 0;
    const projExceeded = est > capUsd;
    if (projExceeded) {
      warnings.push(
        `Project ${projName} API equivalent ($${est.toFixed(2)}) exceeded project cap ($${capUsd.toFixed(2)}).`,
      );
    }
    projectAlerts.push({
      project: projName,
      capUsd,
      estimatedApiUsd: est,
      exceeded: projExceeded,
    });
  }

  const remainingCapUsd = zeroAdditionalCostGuard
    ? 0
    : Number(Math.max(0, bm.monthlyCapUsd - realSpendUsd).toFixed(2));

  return {
    preset: bm.preset,
    monthlyCapUsd: bm.monthlyCapUsd,
    strictZeroCostGuard: bm.strictZeroCostGuard,
    zeroAdditionalCostGuard,
    subscriptionSpendUsd,
    actualApiSpendUsd,
    theoreticalApiValueUsd,
    realSpendUsd,
    estimatedApiEquivalentUsd: theoreticalApiValueUsd,
    remainingCapUsd,
    exceeded,
    warnings,
    projectAlerts,
  };
}

function settingsPrivacyFallback(): boolean {
  return false;
}
