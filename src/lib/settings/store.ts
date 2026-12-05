import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { decryptSecret, encryptSecret } from "@/lib/keys/crypto";
import type { EncryptedSecret } from "@/lib/keys/types";
import {
  atomicWritePrivateFile,
  ensurePrivateDir,
  ensurePrivateFile,
  readSmallFileNoFollow,
  resolveDataDir,
} from "@/lib/security/fs";

export type WebhookEventType =
  | "quota.threshold"
  | "quota.depleted"
  | "quota.recovered"
  | "provider.outage";

export interface WebhookConfig {
  id: string;
  label: string;
  url: string;
  enabled: boolean;
  events: WebhookEventType[];
  hasSecret?: boolean;
}

export interface TokenScopeSettings {
  version: 1;
  privacyMode: boolean;
  historyRetentionDays: number;
  adaptiveRefresh: {
    enabled: boolean;
    minIntervalSec: number;
    maxIntervalSec: number;
  };
  notifications: {
    enabled: boolean;
    desktopMacOS: boolean;
    thresholdPercent: number;
    notifyOnDepletion: boolean;
    notifyOnRecovery: boolean;
    notifyOnOutage: boolean;
    cooldownMinutes: number;
  };
  webhooks: WebhookConfig[];
  vertexBudgets: Record<string, number>;
  subscriptionAlerts: {
    enabled: boolean;
    renewalDays: number[];
    trialEndingDays: number;
    monthlyBudgetUsd?: number;
    underutilizedThresholdPct: number;
  };
  budgetMode: {
    preset:
      | "strict_zero"
      | "zero_additional_cost"
      | "eur_10"
      | "eur_20"
      | "eur_50"
      | "custom";
    monthlyCapUsd: number;
    perProjectCaps: Record<string, number>;
    strictZeroCostGuard: boolean;
    zeroAdditionalCostGuard?: boolean;
  };
  accountDisplayNames: Record<string, string>;
  hiddenVertexProjects: string[];
  hiddenQuotaGroups: {
    byProvider: Record<string, string[]>;
    byAccount: Record<string, string[]>;
  };
}

const DEFAULT_SETTINGS: TokenScopeSettings = {
  version: 1,
  privacyMode: false,
  historyRetentionDays: 30,
  adaptiveRefresh: {
    enabled: true,
    minIntervalSec: 60,
    maxIntervalSec: 600,
  },
  notifications: {
    enabled: true,
    desktopMacOS: true,
    thresholdPercent: 85,
    notifyOnDepletion: true,
    notifyOnRecovery: true,
    notifyOnOutage: true,
    cooldownMinutes: 30,
  },
  webhooks: [],
  vertexBudgets: {},
  subscriptionAlerts: {
    enabled: true,
    renewalDays: [7, 3, 1],
    trialEndingDays: 3,
    underutilizedThresholdPct: 25,
  },
  budgetMode: {
    preset: "eur_20",
    monthlyCapUsd: 21.6,
    perProjectCaps: {},
    strictZeroCostGuard: false,
    zeroAdditionalCostGuard: false,
  },
  accountDisplayNames: {},
  hiddenVertexProjects: [],
  hiddenQuotaGroups: {
    byProvider: {},
    byAccount: {},
  },
};

const webhookEventSchema = z.enum([
  "quota.threshold",
  "quota.depleted",
  "quota.recovered",
  "provider.outage",
]);

const webhookSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  url: z.string().url().max(500),
  enabled: z.boolean(),
  events: z.array(webhookEventSchema).min(1).max(4),
  hasSecret: z.boolean().optional(),
});

export const settingsSchema = z.object({
  version: z.literal(1).optional(),
  privacyMode: z.boolean().optional(),
  historyRetentionDays: z.number().int().min(1).max(365).optional(),
  adaptiveRefresh: z
    .object({
      enabled: z.boolean(),
      minIntervalSec: z.number().int().min(15).max(3600),
      maxIntervalSec: z.number().int().min(30).max(86400),
    })
    .optional(),
  notifications: z
    .object({
      enabled: z.boolean(),
      desktopMacOS: z.boolean(),
      thresholdPercent: z.number().min(1).max(100),
      notifyOnDepletion: z.boolean(),
      notifyOnRecovery: z.boolean(),
      notifyOnOutage: z.boolean(),
      cooldownMinutes: z.number().int().min(1).max(1440),
    })
    .optional(),
  webhooks: z.array(webhookSchema).max(20).optional(),
  vertexBudgets: z.record(z.string().min(1).max(100), z.number().nonnegative()).optional(),
  subscriptionAlerts: z
    .object({
      enabled: z.boolean(),
      renewalDays: z.array(z.number().int().min(0).max(90)).max(10),
      trialEndingDays: z.number().int().min(0).max(30),
      monthlyBudgetUsd: z.number().nonnegative().optional(),
      underutilizedThresholdPct: z.number().min(0).max(100),
    })
    .optional(),
  budgetMode: z
    .object({
      preset: z.enum([
        "strict_zero",
        "zero_additional_cost",
        "eur_10",
        "eur_20",
        "eur_50",
        "custom",
      ]),
      monthlyCapUsd: z.number().nonnegative(),
      perProjectCaps: z.record(z.string().min(1).max(120), z.number().nonnegative()),
      strictZeroCostGuard: z.boolean(),
      zeroAdditionalCostGuard: z.boolean().optional(),
    })
    .optional(),
  accountDisplayNames: z
    .record(z.string().min(1).max(160), z.string().trim().min(1).max(64))
    .optional(),
  hiddenVertexProjects: z.array(z.string().trim().min(1).max(160)).max(200).optional(),
  hiddenQuotaGroups: z
    .object({
      byProvider: z.record(
        z.string().min(1).max(64),
        z.array(z.string().min(1).max(120)).max(100),
      ),
      byAccount: z.record(
        z.string().min(1).max(200),
        z.array(z.string().min(1).max(120)).max(100),
      ),
    })
    .optional(),
});

function settingsPath(): string {
  return join(resolveDataDir(), "settings.json");
}

function webhookSecretsPath(): string {
  return join(resolveDataDir(), "webhook-secrets.json");
}

function mergeSettings(
  partial: Partial<TokenScopeSettings>,
): TokenScopeSettings {
  return {
    version: 1,
    privacyMode: partial.privacyMode ?? DEFAULT_SETTINGS.privacyMode,
    historyRetentionDays:
      partial.historyRetentionDays ?? DEFAULT_SETTINGS.historyRetentionDays,
    adaptiveRefresh: {
      ...DEFAULT_SETTINGS.adaptiveRefresh,
      ...(partial.adaptiveRefresh ?? {}),
    },
    notifications: {
      ...DEFAULT_SETTINGS.notifications,
      ...(partial.notifications ?? {}),
    },
    webhooks: Array.isArray(partial.webhooks)
      ? partial.webhooks.map((w) => ({
          id: w.id,
          label: w.label,
          url: w.url,
          enabled: w.enabled,
          events: w.events,
          hasSecret: Boolean(w.hasSecret),
        }))
      : [],
    vertexBudgets: partial.vertexBudgets ?? {},
    subscriptionAlerts: {
      ...DEFAULT_SETTINGS.subscriptionAlerts,
      ...(partial.subscriptionAlerts ?? {}),
    },
    budgetMode: {
      ...DEFAULT_SETTINGS.budgetMode,
      ...(partial.budgetMode ?? {}),
      zeroAdditionalCostGuard:
        partial.budgetMode?.zeroAdditionalCostGuard ??
        (partial.budgetMode?.preset === "zero_additional_cost"),
      perProjectCaps: {
        ...DEFAULT_SETTINGS.budgetMode.perProjectCaps,
        ...(partial.budgetMode?.perProjectCaps ?? {}),
      },
    },
    accountDisplayNames: partial.accountDisplayNames ?? {},
    hiddenVertexProjects: Array.isArray(partial.hiddenVertexProjects)
      ? Array.from(new Set(partial.hiddenVertexProjects.map((p) => p.trim()).filter(Boolean)))
      : [],
    hiddenQuotaGroups: {
      byProvider: partial.hiddenQuotaGroups?.byProvider ?? {},
      byAccount: partial.hiddenQuotaGroups?.byAccount ?? {},
    },
  };
}

export async function getSettings(): Promise<TokenScopeSettings> {
  const path = settingsPath();
  await ensurePrivateDir(resolveDataDir());
  await ensurePrivateFile(path);

  try {
    const raw = await readSmallFileNoFollow(path, 256 * 1024);
    const parsed = settingsSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return mergeSettings({});
    }
    return mergeSettings(parsed.data);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return mergeSettings({});
    }
    throw error;
  }
}

export async function updateSettings(
  patch: z.infer<typeof settingsSchema>,
): Promise<TokenScopeSettings> {
  const parsed = settingsSchema.parse(patch);
  const current = await getSettings();
  const next = mergeSettings({
    ...current,
    ...parsed,
    adaptiveRefresh: parsed.adaptiveRefresh
      ? { ...current.adaptiveRefresh, ...parsed.adaptiveRefresh }
      : current.adaptiveRefresh,
    notifications: parsed.notifications
      ? { ...current.notifications, ...parsed.notifications }
      : current.notifications,
    webhooks: parsed.webhooks ?? current.webhooks,
    vertexBudgets: parsed.vertexBudgets ?? current.vertexBudgets,
    subscriptionAlerts: parsed.subscriptionAlerts ?? current.subscriptionAlerts,
    budgetMode: parsed.budgetMode ?? current.budgetMode,
    accountDisplayNames: parsed.accountDisplayNames
      ? { ...current.accountDisplayNames, ...parsed.accountDisplayNames }
      : current.accountDisplayNames,
    hiddenVertexProjects:
      parsed.hiddenVertexProjects ?? current.hiddenVertexProjects,
    hiddenQuotaGroups: parsed.hiddenQuotaGroups
      ? {
          byProvider: parsed.hiddenQuotaGroups.byProvider,
          byAccount: parsed.hiddenQuotaGroups.byAccount,
        }
      : current.hiddenQuotaGroups,
  });

  if (next.adaptiveRefresh.maxIntervalSec < next.adaptiveRefresh.minIntervalSec) {
    next.adaptiveRefresh.maxIntervalSec = next.adaptiveRefresh.minIntervalSec;
  }

  await atomicWritePrivateFile(
    settingsPath(),
    `${JSON.stringify(next, null, 2)}\n`,
  );
  return next;
}

export async function setWebhookSecret(
  webhookId: string,
  secret: string,
): Promise<void> {
  const path = webhookSecretsPath();
  await ensurePrivateDir(resolveDataDir());
  await ensurePrivateFile(path);

  let map: Record<string, EncryptedSecret> = {};
  try {
    const raw = await readSmallFileNoFollow(path, 256 * 1024);
    map = JSON.parse(raw) as Record<string, EncryptedSecret>;
  } catch {
    // New secrets file
  }

  map[webhookId] = await encryptSecret(
    secret,
    `tokenscope:webhook:${webhookId}`,
  );
  await atomicWritePrivateFile(path, `${JSON.stringify(map, null, 2)}\n`);
}

export async function getWebhookSecret(
  webhookId: string,
): Promise<string | undefined> {
  try {
    const raw = await readSmallFileNoFollow(webhookSecretsPath(), 256 * 1024);
    const map = JSON.parse(raw) as Record<string, EncryptedSecret>;
    const enc = map[webhookId];
    if (!enc) return undefined;
    return await decryptSecret(enc, `tokenscope:webhook:${webhookId}`);
  } catch {
    return undefined;
  }
}

export async function exportSettingsSafe(): Promise<TokenScopeSettings> {
  const current = await getSettings();
  return {
    ...current,
    webhooks: current.webhooks.map((w) => ({
      id: w.id,
      label: w.label,
      url: w.url,
      enabled: w.enabled,
      events: w.events,
      hasSecret: false,
    })),
  };
}

export async function importSettingsSafe(
  payload: unknown,
): Promise<TokenScopeSettings> {
  const parsed = settingsSchema.parse(payload);
  const current = await getSettings();
  const existingSecretMap = new Map(
    current.webhooks.map((w) => [w.id, Boolean(w.hasSecret)]),
  );

  const sanitizedWebhooks = parsed.webhooks?.map((w) => ({
    id: w.id || randomUUID(),
    label: w.label,
    url: w.url,
    enabled: w.enabled,
    events: w.events,
    hasSecret: existingSecretMap.get(w.id) ?? false,
  }));

  return updateSettings({
    ...parsed,
    webhooks: sanitizedWebhooks,
  });
}
