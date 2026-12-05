import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";
import { listStoredKeySecrets } from "../stored-keys";
import { isRecord } from "../jwt";
import { epochToIso, isoOrUndefined, ProviderError } from "../types";

export interface AntigravityCredentials {
  id: string;
  label: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string;
  source: "env" | "file" | "stored";
  path?: string;
}

function tokenPaths(): string[] {
  const configured = process.env.ANTIGRAVITY_TOKEN_PATH?.trim();

  if (configured) {
    return [configured];
  }

  return [
    join(
      homedir(),
      ".gemini",
      "antigravity-cli",
      "antigravity-oauth-token",
    ),
    join(
      homedir(),
      ".config",
      "antigravity-cli",
      "antigravity-oauth-token",
    ),
  ];
}

function accountDirs(): string[] {
  return [
    join(homedir(), ".gemini", "antigravity-cli", "accounts"),
    join(homedir(), ".config", "antigravity-cli", "accounts"),
  ];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function expiry(value: unknown): string | undefined {
  if (typeof value === "number") {
    return epochToIso(value);
  }

  return isoOrUndefined(value);
}

async function parseTokenFile(
  path: string,
  fallbackLabel: string,
): Promise<AntigravityCredentials | undefined> {
  let raw: string;
  try {
    raw = await readSmallFileNoFollow(path, 512 * 1024);
  } catch {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }

  if (!isRecord(parsed)) {
    return undefined;
  }

  const token = isRecord(parsed.token) ? parsed.token : parsed;
  const accessToken =
    text(token.access_token) ?? text(token.accessToken) ?? undefined;
  const refreshToken =
    text(token.refresh_token) ?? text(token.refreshToken) ?? undefined;
  const expiresAt =
    expiry(token.expiry) ??
    expiry(token.expires_at) ??
    expiry(token.expiresAt);
  const email = text(parsed.email) ?? text(token.email);

  if (!accessToken && !refreshToken) {
    return undefined;
  }

  return {
    id: `antigravity-${createHash("sha256").update(path).digest("hex").slice(0, 10)}`,
    label: email ?? fallbackLabel,
    accessToken,
    refreshToken,
    expiresAt,
    source: "file",
    path,
  };
}

export async function readAllAntigravityCredentials(): Promise<
  AntigravityCredentials[]
> {
  const results: AntigravityCredentials[] = [];
  const seenTokens = new Set<string>();

  const pushUnique = (cred: AntigravityCredentials) => {
    const key = cred.accessToken ?? cred.refreshToken ?? cred.id;
    const fp = createHash("sha256").update(key).digest("hex").slice(0, 16);
    if (seenTokens.has(fp)) return;
    seenTokens.add(fp);
    results.push(cred);
  };

  const envAccess = process.env.ANTIGRAVITY_ACCESS_TOKEN?.trim();
  if (envAccess) {
    pushUnique({
      id: "antigravity-env",
      label: "ANTIGRAVITY_ACCESS_TOKEN",
      accessToken: envAccess,
      refreshToken: process.env.ANTIGRAVITY_REFRESH_TOKEN?.trim() || undefined,
      source: "env",
    });
  }

  for (const path of tokenPaths()) {
    const parsed = await parseTokenFile(path, "Antigravity CLI");
    if (parsed) pushUnique(parsed);
  }

  for (const dir of accountDirs()) {
    try {
      const entries = await readdir(/*turbopackIgnore: true*/ dir);
      for (const name of entries) {
        if (!name.endsWith(".json")) continue;
        const parsed = await parseTokenFile(
          join(dir, name),
          name.replace(/\.json$/i, ""),
        );
        if (parsed) pushUnique(parsed);
      }
    } catch {
      // Directory does not exist
    }
  }

  const stored = await listStoredKeySecrets("antigravity", "api");
  for (const item of stored.items) {
    pushUnique({
      id: item.key.id,
      label: item.key.label,
      accessToken: item.secret,
      source: "stored",
    });
  }

  return results;
}

export async function readAntigravityCredentials(): Promise<AntigravityCredentials> {
  const all = await readAllAntigravityCredentials();
  if (all.length > 0) {
    return all[0];
  }

  throw new ProviderError(
    "not_connected",
    "Antigravity credentials not found; sign in to Antigravity or run the agy CLI once.",
  );
}
