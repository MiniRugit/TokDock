import { createHash } from "node:crypto";

import { refreshGrokBotToken } from "@/lib/auth/grok-bot-oauth";
import {
  listOAuthAccountSecrets,
  updateOAuthAccountIdentity,
  type OAuthAccountSecret,
} from "@/lib/auth/oauth-accounts";
import {
  readGrokBotLocalCredentials,
  type GrokBotLocalCredential,
} from "./credentials/grok-bot";
import {
  exchangeGrokBotApiKey,
  fetchGrokBotEmail,
  fetchGrokBotPeriodUsage,
  fetchGrokBotStatus,
  grokBotFlags,
  grokBotPeriodStart,
  grokBotPlan,
  grokBotReset,
  grokBotUsagePercent,
  type GrokBotPeriodUsage,
  type GrokBotStatus,
} from "./grok-bot-api";
import { decodeJwtPayload } from "./jwt";
import { listStoredKeySecrets } from "./stored-keys";
import {
  clampPercent,
  isoOrUndefined,
  numberOrUndefined,
  ProviderError,
  type ProviderSnapshot,
  type UsageWindow,
} from "./types";
import { notConnectedSnapshot, snapshotFromError } from "./utils";

interface GrokBotAccount {
  accessToken: string;
  teamId?: string;
  accountKey: string;
  label: string;
  email?: string;
  credentialSource: string;
  oauthAccount?: OAuthAccountSecret;
  error?: unknown;
}

function includedWindow(status: GrokBotStatus): UsageWindow | undefined {
  const percent = grokBotUsagePercent(status);
  const flags = grokBotFlags(status);

  if (
    flags.pooled ||
    percent === undefined ||
    flags.includedLimitZero === true ||
    flags.hasNonZeroIncludedLimit === false
  ) {
    return undefined;
  }

  const usedPercent = clampPercent(percent);

  return {
    id: "included-usage",
    label: "Included usage",
    kind: "weekly",
    usedPercent,
    remainingPercent: clampPercent(100 - usedPercent),
    unit: "percent",
    resetsAt: grokBotReset(status),
    quality: "reported",
    confidence: "high",
    source: "Grok Bot dashboard",
    note:
      flags.onDemandEnabled === true
        ? "On-demand overage is enabled."
        : undefined,
  };
}

export function normalizeGrokBotStatus(
  status: GrokBotStatus,
  account: Pick<
    GrokBotAccount,
    "accountKey" | "label" | "email" | "credentialSource"
  >,
  periodUsage?: GrokBotPeriodUsage,
): ProviderSnapshot {
  const flags = grokBotFlags(status);
  const window = includedWindow(status);
  const plan = grokBotPlan(status);
  const isSharedXSub = Boolean(
    plan && /x\s*subscription|xpass|unified/i.test(plan),
  );
  const windows: UsageWindow[] = window
    ? [
        isSharedXSub
          ? {
              ...window,
              note: [
                window.note,
                "Shared weekly pool under The X Subscription (Grok + Cursor + Grok Bot).",
              ]
                .filter(Boolean)
                .join(" "),
            }
          : window,
      ]
    : [];

  const spend = periodUsage?.spendLimitUsage;
  const onDemandUsedCents = numberOrUndefined(
    spend?.individualUsed ?? spend?.totalSpend,
  );
  const onDemandLimitCents = numberOrUndefined(spend?.individualLimit);
  if (
    onDemandUsedCents !== undefined &&
    onDemandLimitCents !== undefined &&
    onDemandLimitCents > 0
  ) {
    const usedUsd = Math.round(onDemandUsedCents) / 100;
    const limitUsd = Math.round(onDemandLimitCents) / 100;
    const usedPercent = clampPercent((usedUsd / limitUsd) * 100);
    windows.push({
      id: "on-demand-spend",
      label: "On-demand spend",
      kind: "monthly",
      used: usedUsd,
      limit: limitUsd,
      remaining: Math.max(0, Math.round((limitUsd - usedUsd) * 100) / 100),
      usedPercent,
      remainingPercent: clampPercent(100 - usedPercent),
      unit: "usd",
      resetsAt: isoOrUndefined(periodUsage?.billingCycleEnd),
      quality: "reported",
      confidence: "high",
      source: "Cursor GetCurrentPeriodUsage",
    });
  }

  const base = {
    provider: "grok-bot" as const,
    account: {
      id: account.accountKey,
      label: account.label,
      email: account.email,
      plan,
    },
    fetchedAt: new Date().toISOString(),
    windows,
    raw: {
      source: "api2.cursor.sh GetSandUsageStatus",
      credential_source: account.credentialSource,
      usage_percent: grokBotUsagePercent(status) ?? null,
      next_reset: grokBotReset(status) ?? null,
      period_start: grokBotPeriodStart(status) ?? null,
      plan: plan ?? null,
      has_available_usage: flags.hasAvailableUsage ?? null,
      has_nonzero_included_limit: flags.hasNonZeroIncludedLimit ?? null,
      included_limit_zero: flags.includedLimitZero ?? null,
      pooled_enterprise_allowance: flags.pooled,
      shared_x_subscription: isSharedXSub,
      on_demand_enabled: flags.onDemandEnabled ?? null,
      on_demand_used_usd:
        onDemandUsedCents !== undefined ? onDemandUsedCents / 100 : null,
      on_demand_limit_usd:
        onDemandLimitCents !== undefined ? onDemandLimitCents / 100 : null,
    },
  };

  if (flags.pooled) {
    return {
      ...base,
      status: "unavailable",
      message:
        "Grok Bot usage is pooled into an enterprise allowance, so this account has no individual window.",
    };
  }

  if (!window) {
    return {
      ...base,
      status: "unavailable",
      message:
        "Grok Bot did not report an included-usage window for this account.",
    };
  }

  return { ...base, status: "ok" };
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function localAccount(
  credential: GrokBotLocalCredential,
): GrokBotAccount {
  return {
    accessToken: credential.accessToken,
    teamId: credential.teamId,
    accountKey: `grok-bot-local-${credential.accountKey}`,
    label: credential.label,
    email: credential.email,
    credentialSource: credential.source,
  };
}

export interface GrokBotResolvedEntry {
  snapshot: ProviderSnapshot;
  credentialSource: string;
  subject?: string;
  email?: string;
}

export function deduplicateGrokBotSnapshots(
  entries: GrokBotResolvedEntry[],
): ProviderSnapshot[] {
  const activeOAuthEmails = new Set<string>();
  const activeOAuthSubjects = new Set<string>();

  for (const entry of entries) {
    if (entry.credentialSource === "oauth-pkce" && entry.snapshot.status === "ok") {
      const email = (entry.email ?? entry.snapshot.account.email)?.trim().toLowerCase();
      if (email) activeOAuthEmails.add(email);
      if (entry.subject?.trim()) activeOAuthSubjects.add(entry.subject.trim());
    }
  }

  return entries
    .filter((entry) => {
      if (
        entry.credentialSource === "oauth-pkce" ||
        entry.credentialSource === "stored-key" ||
        entry.snapshot.status === "ok"
      ) {
        return true;
      }

      const email = (entry.email ?? entry.snapshot.account.email)?.trim().toLowerCase();
      const sub = entry.subject?.trim();
      const matchesVerifiedOAuth =
        (Boolean(email) && activeOAuthEmails.has(email!)) ||
        (Boolean(sub) && activeOAuthSubjects.has(sub!));

      // Hide stale local session only when the verified identity matches an active OAuth account.
      return !matchesVerifiedOAuth;
    })
    .map((entry) => entry.snapshot);
}

export async function fetchGrokBotSnapshots(): Promise<ProviderSnapshot[]> {
  const accounts: GrokBotAccount[] = [];

  try {
    const oauthAccounts = await listOAuthAccountSecrets("grok-bot");
    for (const oauthAccount of oauthAccounts) {
      accounts.push({
        accessToken: oauthAccount.accessToken,
        accountKey: `grok-bot-oauth-${oauthAccount.id}`,
        label: oauthAccount.label,
        email: oauthAccount.email,
        credentialSource: "oauth-pkce",
        oauthAccount,
      });
    }
  } catch {
    // Missing OAuth store must not hide local or API-key accounts.
  }

  for (const credential of await readGrokBotLocalCredentials()) {
    accounts.push(localAccount(credential));
  }

  try {
    const stored = await listStoredKeySecrets("grok-bot", "api");

    for (const item of stored.items) {
      try {
        const accessToken = await exchangeGrokBotApiKey(item.secret);
        accounts.push({
          accessToken,
          accountKey: `grok-bot-${item.key.id}`,
          label: item.key.label,
          email: item.key.email,
          credentialSource: "stored-key",
        });
      } catch (error) {
        accounts.push({
          accessToken: "",
          accountKey: `grok-bot-${item.key.id}`,
          label: item.key.label,
          email: item.key.email,
          credentialSource: "stored-key",
          error,
        });
      }
    }

    for (const failed of stored.errors) {
      accounts.push({
        accessToken: "",
        accountKey: `grok-bot-${failed.key.id}`,
        label: failed.key.label,
        email: failed.key.email,
        credentialSource: "stored-key",
        error: new Error(failed.message),
      });
    }
  } catch {
    // A missing local store must not hide local Grok Bot sessions.
  }

  const seen = new Set<string>();
  const unique = accounts.filter((account) => {
    if (!account.accessToken) {
      return true;
    }
    const hash = tokenHash(account.accessToken);
    if (seen.has(hash)) {
      return false;
    }
    seen.add(hash);
    return true;
  });

  if (unique.length === 0) {
    return [
      notConnectedSnapshot(
        "grok-bot",
        "Grok Bot session not found; sign in to Grok Bot, open Cursor, or add a Cursor API key in API Keys.",
      ),
    ];
  }

  const resolved = await Promise.all(
    unique.map(async (account): Promise<GrokBotResolvedEntry> => {
      const jwtSub = account.oauthAccount?.accountSubject ??
        (account.accessToken
          ? (decodeJwtPayload(account.accessToken)?.sub as string | undefined)
          : undefined);

      if (!account.accessToken) {
        return {
          credentialSource: account.credentialSource,
          subject: jwtSub,
          email: account.email,
          snapshot: snapshotFromError(
            "grok-bot",
            account.error ?? new Error("Grok Bot credential is unavailable"),
            {
              id: account.accountKey,
              label: account.label,
              email: account.email,
            },
          ),
        };
      }

      try {
        let token = account.oauthAccount
          ? await refreshGrokBotToken(account.oauthAccount, false)
          : account.accessToken;

        let status: GrokBotStatus;
        try {
          status = await fetchGrokBotStatus(token, account.teamId);
        } catch (firstErr) {
          if (
            firstErr instanceof ProviderError &&
            firstErr.status === "auth_expired" &&
            account.oauthAccount?.refreshToken
          ) {
            token = await refreshGrokBotToken(account.oauthAccount, true);
            status = await fetchGrokBotStatus(token, account.teamId);
          } else {
            throw firstErr;
          }
        }

        let resolvedEmail = account.email;
        if (account.oauthAccount && !resolvedEmail) {
          resolvedEmail = await fetchGrokBotEmail(token);
          if (resolvedEmail) {
            await updateOAuthAccountIdentity(account.oauthAccount.id, {
              email: resolvedEmail,
              accountSubject: jwtSub,
            }).catch(() => {});
          }
        }

        const periodUsage = await fetchGrokBotPeriodUsage(token, account.teamId);
        const snap = normalizeGrokBotStatus(
          status,
          { ...account, email: resolvedEmail },
          periodUsage,
        );
        return {
          credentialSource: account.credentialSource,
          subject: jwtSub,
          email: resolvedEmail,
          snapshot: snap,
        };
      } catch (error) {
        const friendly =
          error instanceof ProviderError && error.status === "auth_expired"
            ? new ProviderError(
                "auth_expired",
                account.credentialSource === "stored-key"
                  ? "Grok Bot rejected this Cursor API key; validate or replace it."
                  : account.credentialSource === "oauth-pkce"
                    ? "Grok Bot OAuth session expired; run `npx tsx scripts/connect-grok-bot.ts` to reconnect."
                    : "Grok Bot session expired; run `npx tsx scripts/connect-grok-bot.ts` for persistent browser auth.",
              )
            : error;

        return {
          credentialSource: account.credentialSource,
          subject: jwtSub,
          email: account.email,
          snapshot: snapshotFromError("grok-bot", friendly, {
            id: account.accountKey,
            label: account.label,
            email: account.email,
          }),
        };
      }
    }),
  );

  return deduplicateGrokBotSnapshots(resolved);
}
