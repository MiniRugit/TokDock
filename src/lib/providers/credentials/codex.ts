import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";

import { decodeJwtPayload, isRecord } from "../jwt";
import { ProviderError } from "../types";

interface CodexAuthFile {
  auth_mode?: string;
  tokens?: {
    access_token?: string;
    account_id?: string;
    id_token?: string;
  };
}

export interface CodexCredentials {
  accessToken: string;
  accountId?: string;
  email?: string;
  name?: string;
}

export function codexAuthPath(): string {
  return join(homedir(), ".codex", "auth.json");
}

export async function readCodexCredentials(): Promise<CodexCredentials> {
  let raw: string;

  try {
    raw = await readSmallFileNoFollow(codexAuthPath(), 512 * 1024);
  } catch {
    throw new ProviderError(
      "not_connected",
      "Codex auth file not found; sign in with the Codex CLI first",
    );
  }

  let auth: CodexAuthFile;

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!isRecord(parsed)) {
      throw new Error("not an object");
    }

    auth = parsed as CodexAuthFile;
  } catch {
    throw new ProviderError("error", "Codex auth file is malformed");
  }

  const accessToken = auth.tokens?.access_token?.trim();

  if (!accessToken) {
    throw new ProviderError("not_connected", "Codex access token is missing");
  }

  const claims = decodeJwtPayload(auth.tokens?.id_token);

  return {
    accessToken,
    accountId: auth.tokens?.account_id?.trim() || undefined,
    email: typeof claims?.email === "string" ? claims.email : undefined,
    name: typeof claims?.name === "string" ? claims.name : undefined,
  };
}
