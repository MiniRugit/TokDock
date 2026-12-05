import { decryptSecret } from "@/lib/keys/crypto";
import { listStoredKeys } from "@/lib/keys/store";
import type {
  KeyProviderId,
  KeyRole,
  StoredKey,
} from "@/lib/keys/types";

export interface StoredKeySecret {
  key: StoredKey;
  secret: string;
}

export interface StoredKeySecretError {
  key: StoredKey;
  message: string;
}

export async function listStoredKeySecrets(
  provider: KeyProviderId,
  role?: KeyRole,
): Promise<{
  items: StoredKeySecret[];
  errors: StoredKeySecretError[];
}> {
  const keys = await listStoredKeys();
  const items: StoredKeySecret[] = [];
  const errors: StoredKeySecretError[] = [];

  for (const key of keys) {
    if (key.provider !== provider) {
      continue;
    }

    if (role && key.role !== role) {
      continue;
    }

    try {
      items.push({
        key,
        secret: await decryptSecret(key.secret, key.id),
      });
    } catch {
      errors.push({
        key,
        message: "The stored key could not be decrypted with the local master key.",
      });
    }
  }

  return { items, errors };
}
