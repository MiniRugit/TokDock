import { dirname } from "node:path";
import {
  atomicWritePrivateFile,
  ensurePrivateDir,
  ensurePrivateFile,
  readSmallFileNoFollow,
} from "@/lib/security/fs";
import { keyStorePath } from "./crypto";
import type { KeyProviderId, StoredKey } from "./types";

interface KeyStoreFile {
  version: 1;
  keys: StoredKey[];
}

let queue: Promise<unknown> = Promise.resolve();

function withLock<T>(operation: () => Promise<T>): Promise<T> {
  const run = queue.then(operation, operation);
  queue = run.catch(() => undefined);
  return run;
}

function isStoredKey(value: unknown): value is StoredKey {
  if (typeof value !== "object" || value === null) return false;
  const key = value as StoredKey;
  return (
    typeof key.id === "string" &&
    typeof key.provider === "string" &&
    typeof key.label === "string" &&
    (key.role === "api" || key.role === "management") &&
    typeof key.secret === "object" &&
    key.secret !== null
  );
}

async function readStore(): Promise<KeyStoreFile> {
  const path = keyStorePath();
  await ensurePrivateDir(dirname(path));
  await ensurePrivateFile(path);

  try {
    const raw = await readSmallFileNoFollow(path, 5 * 1024 * 1024);
    const parsed = JSON.parse(raw) as KeyStoreFile;
    if (parsed.version !== 1 || !Array.isArray(parsed.keys)) {
      throw new Error("Invalid key store format");
    }
    return {
      version: 1,
      keys: parsed.keys.filter(isStoredKey),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1, keys: [] };
    }
    throw error;
  }
}

async function writeStore(store: KeyStoreFile): Promise<void> {
  await atomicWritePrivateFile(
    keyStorePath(),
    `${JSON.stringify(store, null, 2)}\n`,
  );
}

export async function listStoredKeys(): Promise<StoredKey[]> {
  return withLock(async () => (await readStore()).keys);
}

export async function getStoredKey(id: string): Promise<StoredKey | undefined> {
  return withLock(async () =>
    (await readStore()).keys.find((key) => key.id === id),
  );
}

export async function addStoredKey(key: StoredKey): Promise<void> {
  await withLock(async () => {
    const store = await readStore();
    if (store.keys.some((item) => item.id === key.id)) {
      throw new Error("A key with this id already exists");
    }
    store.keys.push(key);
    await writeStore(store);
  });
}

export async function updateStoredKey(
  id: string,
  patch: Partial<StoredKey>,
): Promise<StoredKey> {
  return withLock(async () => {
    const store = await readStore();
    const index = store.keys.findIndex((key) => key.id === id);
    if (index < 0) throw new Error("Key not found");
    const updated: StoredKey = {
      ...store.keys[index],
      ...patch,
      id,
      updatedAt: new Date().toISOString(),
    };
    store.keys[index] = updated;
    await writeStore(store);
    return updated;
  });
}

export async function deleteStoredKey(id: string): Promise<boolean> {
  return withLock(async () => {
    const store = await readStore();
    const next = store.keys.filter((key) => key.id !== id);
    if (next.length === store.keys.length) return false;
    store.keys = next;
    await writeStore(store);
    return true;
  });
}

export async function findManagementKey(
  provider: KeyProviderId,
  id?: string,
): Promise<StoredKey | undefined> {
  return withLock(async () => {
    const keys = (await readStore()).keys;
    if (id) {
      return keys.find(
        (key) =>
          key.id === id &&
          key.provider === provider &&
          key.role === "management",
      );
    }
    return keys.find(
      (key) => key.provider === provider && key.role === "management",
    );
  });
}
