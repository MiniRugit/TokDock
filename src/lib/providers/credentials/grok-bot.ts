import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";

import { decodeJwtPayload, isRecord } from "../jwt";
import { readCursorCredentials } from "./cursor";

const PLAINTEXT_PREFIX = "plaintext:v1:";
const ACCESS_TOKEN_KEY = "cursor-access-token";
const TEAM_ID_KEY = "cursor-selected-team-id";

interface GrokBotSecrets {
  active?: string;
  accounts?: Record<string, Record<string, string>>;
}

export interface GrokBotLocalCredential {
  accessToken: string;
  teamId?: string;
  accountKey: string;
  label: string;
  email?: string;
  source: "secrets" | "cursor";
}

function secretsPaths(): string[] {
  const configured = process.env.GROKBOT_SECRETS_PATH?.trim();

  if (configured) {
    return [configured];
  }

  return [
    join(
      homedir(),
      "Library",
      "Application Support",
      "Grok Bot",
      "sand-secrets.json",
    ),
    join(homedir(), ".config", "Grok Bot", "sand-secrets.json"),
  ];
}

function plaintext(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith(PLAINTEXT_PREFIX)) {
    return undefined;
  }

  const token = value.slice(PLAINTEXT_PREFIX.length).trim();

  return token || undefined;
}

function labelFor(accountKey: string, accessToken: string): {
  label: string;
  email?: string;
} {
  const claims = decodeJwtPayload(accessToken);
  const email =
    typeof claims?.email === "string" && claims.email.includes("@")
      ? claims.email
      : undefined;
  const subject = typeof claims?.sub === "string" ? claims.sub : undefined;

  return {
    label: email ?? subject ?? accountKey,
    email,
  };
}

async function readSecretsFile(path: string): Promise<GrokBotLocalCredential[]> {
  let raw: string;

  try {
    raw = await readSmallFileNoFollow(path, 512 * 1024);
  } catch {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!isRecord(parsed)) {
    return [];
  }

  let root: unknown = parsed;
  if (typeof parsed["cursor-accounts"] === "string") {
    try {
      const nested: unknown = JSON.parse(parsed["cursor-accounts"]);
      if (isRecord(nested)) {
        root = nested;
      }
    } catch {
      // Keep top-level object
    }
  }

  const secrets = root as GrokBotSecrets;
  const accounts = isRecord(secrets.accounts) ? secrets.accounts : {};
  const ordered = [
    ...(typeof secrets.active === "string" ? [secrets.active] : []),
    ...Object.keys(accounts),
  ];
  const seen = new Set<string>();
  const credentials: GrokBotLocalCredential[] = [];

  for (const accountKey of ordered) {
    if (seen.has(accountKey) || !isRecord(accounts[accountKey])) {
      continue;
    }
    seen.add(accountKey);

    const values = accounts[accountKey] as Record<string, unknown>;
    const accessToken = plaintext(values[ACCESS_TOKEN_KEY]);

    if (!accessToken) {
      continue;
    }

    const { label, email } = labelFor(accountKey, accessToken);
    credentials.push({
      accessToken,
      teamId: plaintext(values[TEAM_ID_KEY]),
      accountKey,
      label,
      email,
      source: "secrets",
    });
  }

  return credentials;
}

export async function readGrokBotLocalCredentials(): Promise<
  GrokBotLocalCredential[]
> {
  for (const path of secretsPaths()) {
    const credentials = await readSecretsFile(path);

    if (credentials.length > 0) {
      return credentials;
    }
  }

  try {
    const cursor = await readCursorCredentials();

    return [
      {
        accessToken: cursor.accessToken,
        accountKey: "cursor-session",
        label: cursor.email ?? "Cursor session",
        email: cursor.email,
        source: "cursor",
      },
    ];
  } catch {
    return [];
  }
}
