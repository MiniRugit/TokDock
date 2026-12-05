import { createHash } from "node:crypto";
import type { KeyMetadata, KeyProviderId, KeyRole } from "@/lib/keys/types";
import { listStoredKeySecrets } from "./stored-keys";
import type { ProviderId, ProviderSnapshot } from "./types";
import { snapshotFromError } from "./utils";

export interface DiscoveredKeyAccount {
  id: string;
  label: string;
  secret: string;
  role: KeyRole;
  source: string;
  email?: string;
  accountId?: string;
  metadata: KeyMetadata;
}

export async function discoverKeyAccounts(options: {
  provider: ProviderId;
  keyProvider?: KeyProviderId;
  envVars?: Array<{ name: string; role?: KeyRole; label?: string }>;
  roles?: KeyRole[];
  extraLocal?: () => Promise<
    Array<{
      id: string;
      label: string;
      secret: string;
      role?: KeyRole;
      source: string;
      metadata?: KeyMetadata;
    }>
  >;
}): Promise<{
  accounts: DiscoveredKeyAccount[];
  errors: ProviderSnapshot[];
}> {
  const accounts: DiscoveredKeyAccount[] = [];
  const errors: ProviderSnapshot[] = [];
  const seen = new Set<string>();
  const keyProvider = options.keyProvider ?? (options.provider as KeyProviderId);

  const pushUnique = (item: DiscoveredKeyAccount) => {
    const fp = createHash("sha256").update(item.secret).digest("hex").slice(0, 16);
    if (seen.has(fp)) return;
    seen.add(fp);
    accounts.push(item);
  };

  for (const envSpec of options.envVars ?? []) {
    const value = process.env[envSpec.name]?.trim();
    if (!value) continue;
    pushUnique({
      id: `${options.provider}-${envSpec.name.toLowerCase()}`,
      label: envSpec.label ?? envSpec.name,
      secret: value,
      role: envSpec.role ?? "api",
      source: "env",
      metadata: {},
    });
  }

  if (options.extraLocal) {
    try {
      const localItems = await options.extraLocal();
      for (const item of localItems) {
        pushUnique({
          id: item.id,
          label: item.label,
          secret: item.secret,
          role: item.role ?? "api",
          source: item.source,
          metadata: item.metadata ?? {},
        });
      }
    } catch {
      // Optional local discovery failures should not block stored keys.
    }
  }

  const roles = options.roles ?? ["api"];
  for (const role of roles) {
    const stored = await listStoredKeySecrets(keyProvider, role);
    for (const item of stored.items) {
      pushUnique({
        id: item.key.id,
        label: item.key.label,
        secret: item.secret,
        role: item.key.role,
        source: "stored",
        email: item.key.email,
        accountId: item.key.accountId,
        metadata: item.key.metadata,
      });
    }
    for (const err of stored.errors) {
      errors.push(
        snapshotFromError(options.provider, new Error(err.message), {
          id: err.key.id,
          label: err.key.label,
        }),
      );
    }
  }

  return { accounts, errors };
}
