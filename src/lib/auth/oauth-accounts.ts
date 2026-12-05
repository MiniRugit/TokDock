import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { decryptSecret, encryptSecret } from "@/lib/keys/crypto";
import type { EncryptedSecret } from "@/lib/keys/types";
import {
  atomicWritePrivateFile,
  ensurePrivateDir,
  ensurePrivateFile,
  readSmallFileNoFollow,
  resolveDataDir,
} from "@/lib/security/fs";

export type OAuthAccountProvider = "antigravity" | "grok-bot" | "x-subscription";

export interface OAuthAccountMetadata {
  id: string;
  provider: OAuthAccountProvider;
  label: string;
  email?: string;
  accountSubject?: string;
  expiryDateSeconds?: number;
  hasRefreshToken: boolean;
  metadata?: Record<string, string>;
  addedAt: string;
  updatedAt: string;
}

export interface OAuthAccountSecret extends OAuthAccountMetadata {
  accessToken: string;
  refreshToken?: string;
}

interface StoredOAuthAccountRecord {
  id: string;
  provider: OAuthAccountProvider;
  label: string;
  email?: string;
  accountSubject?: string;
  expiryDateSeconds?: number;
  metadata?: Record<string, string>;
  addedAt: string;
  updatedAt: string;
  encryptedAccessToken: EncryptedSecret;
  encryptedRefreshToken?: EncryptedSecret;
}

interface StoredOAuthAccountFile {
  version: 1;
  accounts: StoredOAuthAccountRecord[];
}

export interface UpsertOAuthAccountInput {
  provider: OAuthAccountProvider;
  label: string;
  email?: string;
  accountSubject?: string;
  accessToken: string;
  refreshToken?: string;
  expiryDateSeconds?: number;
  metadata?: Record<string, string>;
}

const VALID_PROVIDERS = new Set<OAuthAccountProvider>([
  "antigravity",
  "grok-bot",
  "x-subscription",
]);

function storePath(): string {
  return join(resolveDataDir(), "oauth-accounts.json");
}

function aadFor(
  id: string,
  provider: OAuthAccountProvider,
  kind: "access" | "refresh",
): string {
  return `tokenscope:oauth:${provider}:${id}:${kind}`;
}

async function readStore(): Promise<StoredOAuthAccountFile> {
  const path = storePath();
  await ensurePrivateDir(resolveDataDir());
  await ensurePrivateFile(path);

  try {
    const raw = await readSmallFileNoFollow(path, 2 * 1024 * 1024);
    const parsed = JSON.parse(raw) as Partial<StoredOAuthAccountFile>;
    if (!parsed || !Array.isArray(parsed.accounts)) {
      return { version: 1, accounts: [] };
    }
    return {
      version: 1,
      accounts: parsed.accounts.filter(
        (item): item is StoredOAuthAccountRecord =>
          Boolean(
            item &&
              typeof item.id === "string" &&
              VALID_PROVIDERS.has(item.provider) &&
              item.encryptedAccessToken,
          ),
      ),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1, accounts: [] };
    }
    throw error;
  }
}

async function writeStore(store: StoredOAuthAccountFile): Promise<void> {
  await atomicWritePrivateFile(storePath(), `${JSON.stringify(store, null, 2)}\n`);
}

function toMetadata(record: StoredOAuthAccountRecord): OAuthAccountMetadata {
  return {
    id: record.id,
    provider: record.provider,
    label: record.label,
    email: record.email,
    accountSubject: record.accountSubject,
    expiryDateSeconds: record.expiryDateSeconds,
    hasRefreshToken: Boolean(record.encryptedRefreshToken),
    metadata: record.metadata,
    addedAt: record.addedAt,
    updatedAt: record.updatedAt,
  };
}

export async function listOAuthAccounts(
  provider?: OAuthAccountProvider,
): Promise<OAuthAccountMetadata[]> {
  const store = await readStore();
  return store.accounts
    .filter((item) => !provider || item.provider === provider)
    .map(toMetadata);
}

export async function listOAuthAccountSecrets(
  provider: OAuthAccountProvider,
): Promise<OAuthAccountSecret[]> {
  const store = await readStore();
  const matching = store.accounts.filter((item) => item.provider === provider);
  const secrets: OAuthAccountSecret[] = [];

  for (const record of matching) {
    try {
      const accessToken = await decryptSecret(
        record.encryptedAccessToken,
        aadFor(record.id, record.provider, "access"),
      );
      const refreshToken = record.encryptedRefreshToken
        ? await decryptSecret(
            record.encryptedRefreshToken,
            aadFor(record.id, record.provider, "refresh"),
          )
        : undefined;

      secrets.push({
        ...toMetadata(record),
        accessToken,
        refreshToken,
      });
    } catch {
      // Skip unreadable records without exposing secrets.
    }
  }

  return secrets;
}

export async function upsertOAuthAccount(
  input: UpsertOAuthAccountInput,
): Promise<OAuthAccountMetadata> {
  const store = await readStore();
  const now = new Date().toISOString();
  const normalizedEmail = input.email?.trim().toLowerCase();
  const normalizedSubject = input.accountSubject?.trim();

  const existingIndex = store.accounts.findIndex((item) => {
    if (item.provider !== input.provider) return false;
    if (normalizedSubject && item.accountSubject === normalizedSubject) {
      return true;
    }
    if (
      normalizedEmail &&
      item.email &&
      item.email.toLowerCase() === normalizedEmail
    ) {
      return true;
    }
    return false;
  });

  const id =
    existingIndex >= 0 ? store.accounts[existingIndex].id : randomUUID();
  const addedAt =
    existingIndex >= 0 ? store.accounts[existingIndex].addedAt : now;
  const encryptedAccessToken = await encryptSecret(
    input.accessToken,
    aadFor(id, input.provider, "access"),
  );

  let encryptedRefreshToken: EncryptedSecret | undefined =
    existingIndex >= 0
      ? store.accounts[existingIndex].encryptedRefreshToken
      : undefined;
  if (input.refreshToken?.trim()) {
    encryptedRefreshToken = await encryptSecret(
      input.refreshToken.trim(),
      aadFor(id, input.provider, "refresh"),
    );
  }

  const record: StoredOAuthAccountRecord = {
    id,
    provider: input.provider,
    label: input.label.trim() || input.email?.trim() || id,
    email: input.email?.trim() || store.accounts[existingIndex]?.email,
    accountSubject:
      normalizedSubject || store.accounts[existingIndex]?.accountSubject,
    expiryDateSeconds: input.expiryDateSeconds,
    metadata: input.metadata ?? store.accounts[existingIndex]?.metadata,
    addedAt,
    updatedAt: now,
    encryptedAccessToken,
    encryptedRefreshToken,
  };

  if (existingIndex >= 0) {
    store.accounts[existingIndex] = record;
  } else {
    store.accounts.push(record);
  }

  await writeStore(store);
  return toMetadata(record);
}

export async function updateOAuthAccountTokens(
  id: string,
  tokens: {
    accessToken: string;
    refreshToken?: string;
    expiryDateSeconds?: number;
  },
): Promise<OAuthAccountMetadata | undefined> {
  const store = await readStore();
  const index = store.accounts.findIndex((item) => item.id === id);
  if (index < 0) {
    return undefined;
  }

  const existing = store.accounts[index];
  const encryptedAccessToken = await encryptSecret(
    tokens.accessToken,
    aadFor(existing.id, existing.provider, "access"),
  );
  const encryptedRefreshToken = tokens.refreshToken?.trim()
    ? await encryptSecret(
        tokens.refreshToken.trim(),
        aadFor(existing.id, existing.provider, "refresh"),
      )
    : existing.encryptedRefreshToken;

  const updated: StoredOAuthAccountRecord = {
    ...existing,
    expiryDateSeconds:
      tokens.expiryDateSeconds ?? existing.expiryDateSeconds,
    updatedAt: new Date().toISOString(),
    encryptedAccessToken,
    encryptedRefreshToken,
  };

  store.accounts[index] = updated;
  await writeStore(store);
  return toMetadata(updated);
}

export async function deleteOAuthAccount(id: string): Promise<boolean> {
  const store = await readStore();
  const next = store.accounts.filter((item) => item.id !== id);
  if (next.length === store.accounts.length) {
    return false;
  }
  await writeStore({ version: 1, accounts: next });
  return true;
}

export async function renameOAuthAccount(
  id: string,
  label: string,
): Promise<OAuthAccountMetadata | undefined> {
  const trimmed = label.trim();
  if (!trimmed) {
    throw new Error("Account label cannot be empty.");
  }
  const store = await readStore();
  const index = store.accounts.findIndex((item) => item.id === id);
  if (index < 0) return undefined;

  const updated: StoredOAuthAccountRecord = {
    ...store.accounts[index],
    label: trimmed.slice(0, 80),
    updatedAt: new Date().toISOString(),
  };
  store.accounts[index] = updated;
  await writeStore(store);
  return toMetadata(updated);
}

export async function updateOAuthAccountIdentity(
  id: string,
  identity: { email?: string; accountSubject?: string },
): Promise<OAuthAccountMetadata | undefined> {
  const store = await readStore();
  const index = store.accounts.findIndex((item) => item.id === id);
  if (index < 0) return undefined;

  const existing = store.accounts[index];
  const nextEmail = identity.email?.trim() || existing.email;
  const nextSub = identity.accountSubject?.trim() || existing.accountSubject;
  if (nextEmail === existing.email && nextSub === existing.accountSubject) {
    return toMetadata(existing);
  }

  const updated: StoredOAuthAccountRecord = {
    ...existing,
    email: nextEmail,
    accountSubject: nextSub,
    updatedAt: new Date().toISOString(),
  };
  store.accounts[index] = updated;
  await writeStore(store);
  return toMetadata(updated);
}
