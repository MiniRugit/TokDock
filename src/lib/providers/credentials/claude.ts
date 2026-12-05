import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";
import { promisify } from "node:util";

import { isRecord } from "../jwt";
import { ProviderError } from "../types";

const execFileAsync = promisify(execFile);
const KEYCHAIN_SERVICE = "Claude Code-credentials";

interface ClaudeOAuthCredentials {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  subscriptionType?: string;
  scopes?: string[];
}

interface ClaudeCredentialsFile {
  claudeAiOauth?: ClaudeOAuthCredentials;
}

export interface ClaudeCredentials {
  accessToken: string;
  expiresAt?: number;
  subscriptionType?: string;
  source: "keychain" | "file";
}

export function claudeCredentialsPath(): string {
  return join(homedir(), ".claude", ".credentials.json");
}

async function readKeychain(): Promise<{
  raw?: string;
  error?: "not_found" | "denied";
}> {
  if (process.platform !== "darwin") {
    return {};
  }

  try {
    const { stdout } = await execFileAsync(
      "/usr/bin/security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
      { timeout: 5_000, maxBuffer: 1024 * 1024 },
    );
    const raw = stdout.trim();

    return raw ? { raw } : { error: "not_found" };
  } catch (error) {
    const code =
      isRecord(error) && "code" in error ? (error as { code?: unknown }).code : undefined;

    return { error: code === 44 || code === "44" ? "not_found" : "denied" };
  }
}

async function readFileCredentials(): Promise<string | undefined> {
  try {
    return await readSmallFileNoFollow(claudeCredentialsPath(), 512 * 1024);
  } catch {
    return undefined;
  }
}

export async function readClaudeCredentials(): Promise<ClaudeCredentials> {
  const keychain = await readKeychain();
  const raw = keychain.raw ?? (await readFileCredentials());

  if (!raw) {
    if (keychain.error === "denied") {
      throw new ProviderError(
        "error",
        "Claude Keychain access was denied; allow access or run Claude Code",
      );
    }

    throw new ProviderError(
      "not_connected",
      "Claude Code credentials not found; sign in with the Claude Code CLI first",
    );
  }

  let parsed: ClaudeCredentialsFile;

  try {
    const value: unknown = JSON.parse(raw);

    if (!isRecord(value)) {
      throw new Error("not an object");
    }

    parsed = value as ClaudeCredentialsFile;
  } catch {
    throw new ProviderError("error", "Claude Code credentials are malformed");
  }

  const oauth = parsed.claudeAiOauth;
  const accessToken = oauth?.accessToken?.trim();

  if (!accessToken) {
    throw new ProviderError("not_connected", "Claude Code access token is missing");
  }

  if (
    typeof oauth?.expiresAt === "number" &&
    oauth.expiresAt > 0 &&
    oauth.expiresAt <= Date.now()
  ) {
    throw new ProviderError(
      "auth_expired",
      "Claude Code token expired; run Claude Code to refresh it",
    );
  }

  return {
    accessToken,
    expiresAt: oauth?.expiresAt,
    subscriptionType: oauth?.subscriptionType,
    source: keychain.raw ? "keychain" : "file",
  };
}
