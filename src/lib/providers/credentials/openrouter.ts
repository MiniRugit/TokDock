import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";

import { isRecord } from "../jwt";
import { ProviderError } from "../types";

interface OpenRouterAuthFile {
  openrouter?: {
    key?: string;
    type?: string;
  };
}

export interface OpenRouterCredentials {
  apiKey: string;
  source: "env" | "opencode-auth" | "stored";
}

export function openRouterAuthPath(): string {
  return join(homedir(), ".local", "share", "opencode", "auth.json");
}

export async function readOpenRouterCredentials(): Promise<OpenRouterCredentials> {
  const envKey = process.env.OPENROUTER_API_KEY?.trim();

  if (envKey) {
    return { apiKey: envKey, source: "env" };
  }

  let raw: string;

  try {
    raw = await readSmallFileNoFollow(openRouterAuthPath(), 512 * 1024);
  } catch {
    throw new ProviderError(
      "not_connected",
      "OpenRouter API key not found; set OPENROUTER_API_KEY or sign in with OpenCode",
    );
  }

  let auth: OpenRouterAuthFile;

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!isRecord(parsed)) {
      throw new Error("not an object");
    }

    auth = parsed as OpenRouterAuthFile;
  } catch {
    throw new ProviderError("error", "OpenCode auth file is malformed");
  }

  const apiKey = auth.openrouter?.key?.trim();

  if (!apiKey) {
    throw new ProviderError(
      "not_connected",
      "OpenRouter API key not found; set OPENROUTER_API_KEY or sign in with OpenCode",
    );
  }

  return { apiKey, source: "opencode-auth" };
}
