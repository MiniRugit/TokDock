import { randomUUID } from "node:crypto";
import { keyAdapters, keyProviderCatalog } from "./adapters";
import { redactSecrets } from "@/lib/security/redact";
import { decryptSecret, encryptSecret, fingerprintSecret } from "./crypto";
import {
  addStoredKey,
  deleteStoredKey,
  findManagementKey,
  getStoredKey,
  listStoredKeys,
  updateStoredKey,
} from "./store";
import type {
  CreateKeyInput,
  KeyCapabilities,
  KeyProviderId,
  KeySummary,
  KeyUsageResult,
  KeyValidationResult,
  ProvisionKeyInput,
  ProvisionKeyResult,
  RotateKeyResult,
  StoredKey,
} from "./types";

interface NewKeyInput extends CreateKeyInput {
  keyHash?: string;
  lastRotatedAt?: string;
}

interface ProviderCatalogEntry {
  provider: KeyProviderId;
  name: string;
  capabilities: KeyCapabilities;
}

function toSummary(key: StoredKey): KeySummary {
  const {
    secret: _secret,
    ...summary
  } = key;
  void _secret;
  return summary;
}

const MANAGEMENT_PROVIDERS = new Set<KeyProviderId>([
  "openrouter",
  "openai",
  "anthropic",
  "grok",
]);

async function storeNewKey(input: NewKeyInput): Promise<KeySummary> {
  const adapter = keyAdapters[input.provider];
  if (!adapter) throw new Error("Unknown key provider");

  const role = input.role ?? "api";
  if (role === "management" && !MANAGEMENT_PROVIDERS.has(input.provider)) {
    throw new Error(
      "Management/Admin keys are only supported for OpenRouter, OpenAI, Anthropic, and xAI Grok",
    );
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  const key: StoredKey = {
    id,
    provider: input.provider,
    label: input.label,
    role,
    accountId: input.accountId,
    email: input.email,
    keyHash: input.keyHash,
    fingerprint: fingerprintSecret(input.secret),
    createdAt: now,
    updatedAt: now,
    lastRotatedAt: input.lastRotatedAt,
    expiresAt: input.expiresAt,
    metadata: input.metadata ?? {},
    secret: await encryptSecret(input.secret, id),
  };

  await addStoredKey(key);
  return toSummary(key);
}

export async function listKeySummaries(): Promise<KeySummary[]> {
  return (await listStoredKeys()).map(toSummary);
}

export async function getKeySummary(id: string): Promise<KeySummary> {
  const key = await getStoredKey(id);
  if (!key) throw new Error("Key not found");
  return toSummary(key);
}

export async function createKey(input: CreateKeyInput): Promise<KeySummary> {
  return storeNewKey(input);
}

export async function updateKeyLabel(
  id: string,
  label: string,
): Promise<KeySummary> {
  return toSummary(await updateStoredKey(id, { label }));
}

export async function revealKey(
  id: string,
): Promise<{ secret: string; key: KeySummary }> {
  const key = await getStoredKey(id);
  if (!key) throw new Error("Key not found");
  return {
    secret: await decryptSecret(key.secret, key.id),
    key: toSummary(key),
  };
}

export async function validateKey(id: string): Promise<KeyValidationResult> {
  const key = await getStoredKey(id);
  if (!key) throw new Error("Key not found");
  const adapter = keyAdapters[key.provider];
  if (!adapter.capabilities.validate) {
    throw new Error(`${adapter.name} does not support validation`);
  }

  const secret = await decryptSecret(key.secret, key.id);
  const result = await adapter.validate(secret, key);
  const sanitized = {
    ...result,
    message: result.message ? redactSecrets(result.message) : result.message,
  };
  await updateStoredKey(id, {
    lastValidatedAt: sanitized.checkedAt,
    lastValidationStatus: sanitized.status,
    lastValidationMessage: sanitized.message,
    accountId: sanitized.accountId ?? key.accountId,
    email: sanitized.email ?? key.email,
  });
  return sanitized;
}

export async function getKeyUsage(id: string): Promise<KeyUsageResult> {
  const key = await getStoredKey(id);
  if (!key) throw new Error("Key not found");
  const adapter = keyAdapters[key.provider];
  if (!adapter.capabilities.usage || !adapter.usage) {
    throw new Error(`${adapter.name} does not support usage lookup`);
  }
  const secret = await decryptSecret(key.secret, key.id);
  return adapter.usage(secret, key);
}

export async function removeKey(id: string): Promise<boolean> {
  return deleteStoredKey(id);
}

async function managementSecret(
  provider: KeyProviderId,
  managementKeyId?: string,
): Promise<{ secret: string; key: StoredKey }> {
  const key = await findManagementKey(provider, managementKeyId);
  if (!key) {
    throw new Error(
      "Add a management key for this provider before provisioning keys",
    );
  }
  return {
    secret: await decryptSecret(key.secret, key.id),
    key,
  };
}

export async function provisionKey(
  input: ProvisionKeyInput,
): Promise<ProvisionKeyResult> {
  const adapter = keyAdapters[input.provider];
  if (!adapter.capabilities.create || !adapter.create) {
    throw new Error(`${adapter.name} does not support key creation`);
  }

  const management = await managementSecret(
    input.provider,
    input.managementKeyId,
  );
  const created = await adapter.create(management.secret, input);
  const key = await storeNewKey({
    provider: input.provider,
    label: input.label,
    secret: created.secret,
    role: "api",
    accountId: created.accountId,
    email: created.email,
    expiresAt: created.expiresAt ?? input.expiresAt,
    keyHash: created.keyHash,
    metadata: {
      ...created.metadata,
      management_key_id: management.key.id,
    },
  });

  return { key, secret: created.secret };
}

export async function revokeKey(
  id: string,
  managementKeyId?: string,
): Promise<KeySummary> {
  const key = await getStoredKey(id);
  if (!key) throw new Error("Key not found");
  const adapter = keyAdapters[key.provider];
  if (!adapter.capabilities.revoke || !adapter.revoke) {
    throw new Error(`${adapter.name} does not support remote revocation`);
  }

  const management = await managementSecret(key.provider, managementKeyId);
  await adapter.revoke(management.secret, key);
  await deleteStoredKey(id);
  return toSummary(key);
}

export async function rotateKey(
  id: string,
  managementKeyId?: string,
  newSecret?: string,
): Promise<RotateKeyResult> {
  const oldKey = await getStoredKey(id);
  if (!oldKey) throw new Error("Key not found");

  if (newSecret !== undefined) {
    const trimmed = newSecret.trim();
    if (!trimmed) {
      throw new Error("New secret must not be empty");
    }
    const now = new Date().toISOString();
    const updated = await updateStoredKey(id, {
      secret: await encryptSecret(trimmed, id),
      fingerprint: fingerprintSecret(trimmed),
      lastRotatedAt: now,
      lastValidatedAt: undefined,
      lastValidationStatus: undefined,
      lastValidationMessage: undefined,
    });
    return {
      key: toSummary(updated),
      secret: trimmed,
      revokedOld: false,
    };
  }

  const adapter = keyAdapters[oldKey.provider];
  if (
    !adapter.capabilities.rotate ||
    !adapter.create ||
    !adapter.revoke
  ) {
    throw new Error(`${adapter.name} does not support automatic remote rotation; provide a new secret to rotate locally`);
  }
  if (oldKey.role === "management") {
    throw new Error("Management keys cannot be rotated remotely from TokenScope");
  }
  if (oldKey.provider !== "openrouter") {
    throw new Error("Remote rotation is only available for OpenRouter");
  }

  const fallbackManagementId =
    typeof oldKey.metadata.management_key_id === "string"
      ? oldKey.metadata.management_key_id
      : undefined;
  const management = await managementSecret(
    oldKey.provider,
    managementKeyId ?? fallbackManagementId,
  );

  const created = await adapter.create(management.secret, {
    provider: "openrouter",
    label: `${oldKey.label} (rotated)`,
    limit:
      typeof oldKey.metadata.limit === "number"
        ? oldKey.metadata.limit
        : undefined,
    limitReset:
      oldKey.metadata.limit_reset === "daily" ||
      oldKey.metadata.limit_reset === "weekly" ||
      oldKey.metadata.limit_reset === "monthly"
        ? oldKey.metadata.limit_reset
        : undefined,
    expiresAt: oldKey.expiresAt,
    includeByokInLimit:
      typeof oldKey.metadata.include_byok_in_limit === "boolean"
        ? oldKey.metadata.include_byok_in_limit
        : undefined,
    managementKeyId: management.key.id,
  });

  const newKey = await storeNewKey({
    provider: "openrouter",
    label: `${oldKey.label} (rotated)`,
    secret: created.secret,
    role: "api",
    accountId: created.accountId,
    email: created.email,
    lastRotatedAt: new Date().toISOString(),
    expiresAt: created.expiresAt ?? oldKey.expiresAt,
    keyHash: created.keyHash,
    metadata: {
      ...created.metadata,
      management_key_id: management.key.id,
    },
  });

  let revokedOld = false;
  let warning: string | undefined;
  if (!oldKey.keyHash) {
    warning =
      "The old key has no OpenRouter hash, so it was kept locally and may still be active remotely.";
  } else {
    try {
      await adapter.revoke(management.secret, oldKey);
      await deleteStoredKey(oldKey.id);
      revokedOld = true;
    } catch (error) {
      warning = redactSecrets(
        `New key created, but the old key could not be revoked: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }

  return { key: newKey, secret: created.secret, revokedOld, warning };
}

export function capabilities(): ProviderCatalogEntry[] {
  return keyProviderCatalog;
}
