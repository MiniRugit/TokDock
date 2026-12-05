import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import {
  ensurePrivateDir,
  ensurePrivateFile,
  readBinaryFileNoFollow,
  resolveDataDir,
  writePrivateFileExclusive,
} from "@/lib/security/fs";
import {
  isKeychainEnabled,
  readKeychainMasterKey,
  writeKeychainMasterKey,
} from "@/lib/security/keychain";
import type { EncryptedSecret } from "./types";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;

export type MasterKeySource = "env" | "keychain" | "file";

let cachedMasterKey: { key: Buffer; source: MasterKeySource } | undefined;

function dataDir(): string {
  return resolveDataDir();
}

export function keyStorePath(): string {
  return join(dataDir(), "keys.json");
}

function masterKeyPath(): string {
  return join(dataDir(), "master.key");
}

export function resetMasterKeyCache(): void {
  cachedMasterKey = undefined;
}

export function getMasterKeySource(): MasterKeySource {
  if (process.env.TOKENSCOPE_MASTER_KEY?.trim()) {
    return "env";
  }
  if (cachedMasterKey) {
    return cachedMasterKey.source;
  }
  return isKeychainEnabled() ? "keychain" : "file";
}

async function readLocalMasterKeyFile(path: string): Promise<Buffer | undefined> {
  await ensurePrivateFile(path);

  try {
    const key = await readBinaryFileNoFollow(path, 1024);
    if (key.length !== KEY_BYTES) {
      throw new Error(`${path} must contain exactly 32 bytes`);
    }
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

async function migrateFileKeyToKeychain(
  filePath: string,
  fileKey: Buffer,
): Promise<boolean> {
  try {
    await writeKeychainMasterKey(fileKey);
    const verified = await readKeychainMasterKey();
    if (!verified || verified.length !== fileKey.length || !timingSafeEqual(verified, fileKey)) {
      return false;
    }

    const migratedPath = `${filePath}.migrated`;
    try {
      await rename(filePath, migratedPath);
      await ensurePrivateFile(migratedPath);
    } catch {
      // Keep original file intact if rename fails; never risk data loss.
    }
    return true;
  } catch {
    return false;
  }
}

async function loadOrCreateMasterKey(): Promise<Buffer> {
  const envKey = process.env.TOKENSCOPE_MASTER_KEY?.trim();
  if (envKey) {
    const key = Buffer.from(envKey, "base64");
    if (key.length !== KEY_BYTES) {
      throw new Error(
        "TOKENSCOPE_MASTER_KEY must be a base64-encoded 32-byte key",
      );
    }
    cachedMasterKey = { key, source: "env" };
    return key;
  }

  if (cachedMasterKey) {
    return cachedMasterKey.key;
  }

  const directory = dataDir();
  const path = masterKeyPath();
  await ensurePrivateDir(directory);

  if (isKeychainEnabled()) {
    try {
      const existingKeychain = await readKeychainMasterKey();
      if (existingKeychain) {
        cachedMasterKey = { key: existingKeychain, source: "keychain" };
        return existingKeychain;
      }

      const existingFile = await readLocalMasterKeyFile(path);
      if (existingFile) {
        const migrated = await migrateFileKeyToKeychain(path, existingFile);
        cachedMasterKey = {
          key: existingFile,
          source: migrated ? "keychain" : "file",
        };
        return existingFile;
      }

      const generated = randomBytes(KEY_BYTES);
      await writeKeychainMasterKey(generated);
      const verified = await readKeychainMasterKey();
      if (verified && verified.length === KEY_BYTES && timingSafeEqual(verified, generated)) {
        cachedMasterKey = { key: generated, source: "keychain" };
        return generated;
      }
    } catch {
      // Fall back to private 0600 file if Keychain is locked or unavailable.
    }
  }

  const existingFile = await readLocalMasterKeyFile(path);
  if (existingFile) {
    cachedMasterKey = { key: existingFile, source: "file" };
    return existingFile;
  }

  const key = randomBytes(KEY_BYTES);

  try {
    await writePrivateFileExclusive(path, key);
    cachedMasterKey = { key, source: "file" };
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      const existing = await readBinaryFileNoFollow(path, 1024);
      if (existing.length !== KEY_BYTES) {
        throw new Error(`${path} must contain exactly 32 bytes`);
      }
      cachedMasterKey = { key: existing, source: "file" };
      return existing;
    }
    throw error;
  }
}

export async function encryptSecret(
  plaintext: string,
  aad: string,
): Promise<EncryptedSecret> {
  const key = await loadOrCreateMasterKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

export async function decryptSecret(
  secret: EncryptedSecret,
  aad: string,
): Promise<string> {
  if (secret.v !== 1) {
    throw new Error("Unsupported secret format");
  }

  const key = await loadOrCreateMasterKey();
  const tag = Buffer.from(secret.tag, "base64");
  if (tag.length !== 16) {
    throw new Error("Invalid authentication tag length");
  }
  const decipher = createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(secret.iv, "base64"),
    { authTagLength: 16 },
  );
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);

  return Buffer.concat([
    decipher.update(Buffer.from(secret.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function fingerprintSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex").slice(0, 16);
}
