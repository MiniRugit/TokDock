import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";
import { isRecord } from "../jwt";
import { ProviderError } from "../types";

export interface GeminiOAuthCredentials {
  accessToken: string;
  expiresAt?: string;
  expired: boolean;
  path: string;
}

export function geminiOAuthPath(): string {
  return (
    process.env.GEMINI_OAUTH_PATH?.trim() ||
    join(homedir(), ".gemini", "oauth_creds.json")
  );
}

export async function readGeminiOAuthCredentials(): Promise<GeminiOAuthCredentials> {
  const path = geminiOAuthPath();
  let raw: string;

  try {
    raw = await readSmallFileNoFollow(path, 512 * 1024);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProviderError(
        "not_connected",
        "Gemini CLI OAuth credentials not found (~/.gemini/oauth_creds.json); run Gemini CLI to sign in.",
      );
    }
    throw new ProviderError("error", "Gemini CLI OAuth file could not be read");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProviderError("error", "Gemini CLI OAuth file is malformed");
  }

  if (!isRecord(parsed)) {
    throw new ProviderError("error", "Gemini CLI OAuth file is invalid");
  }

  const accessToken =
    typeof parsed.access_token === "string" && parsed.access_token.trim()
      ? parsed.access_token.trim()
      : undefined;

  if (!accessToken) {
    throw new ProviderError(
      "auth_expired",
      "Gemini CLI OAuth access token is missing; run Gemini CLI to sign in again.",
    );
  }

  const expiryMs =
    typeof parsed.expiry_date === "number" && Number.isFinite(parsed.expiry_date)
      ? parsed.expiry_date
      : undefined;
  const expiresAt =
    expiryMs !== undefined ? new Date(expiryMs).toISOString() : undefined;
  const expired = expiryMs !== undefined && expiryMs <= Date.now();

  return {
    accessToken,
    expiresAt,
    expired,
    path,
  };
}
