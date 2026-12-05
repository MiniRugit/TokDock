import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";
import { ProviderError } from "../types";

export const DEFAULT_APINEX_BASE_URL = "https://api.apinex.bond/v1";

export interface ApinexCredentials {
  apiKey: string;
  baseUrl: string;
  source: "env" | "config";
}

export function apinexConfigPath(): string {
  return join(homedir(), ".config", "apinex", "config.json");
}

export async function readApinexCredentials(): Promise<ApinexCredentials> {
  const envKey = process.env.APINEX_API_KEY?.trim();
  const envBase = process.env.APINEX_BASE_URL?.trim();

  if (envKey) {
    return {
      apiKey: envKey,
      baseUrl: envBase || DEFAULT_APINEX_BASE_URL,
      source: "env",
    };
  }

  let raw: string;

  try {
    raw = await readSmallFileNoFollow(apinexConfigPath(), 512 * 1024);
  } catch {
    throw new ProviderError(
      "not_connected",
      "APInex credentials not found; set APINEX_API_KEY, configure ~/.config/apinex/config.json, or add an APInex key in /keys.",
    );
  }

  let config: Record<string, unknown>;

  try {
    const parsed: unknown = JSON.parse(raw);

    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("not an object");
    }

    config = parsed as Record<string, unknown>;
  } catch {
    throw new ProviderError("error", "APInex config file is malformed");
  }

  const apiKey =
    typeof config.api_key === "string" && config.api_key.trim()
      ? config.api_key.trim()
      : typeof config.apiKey === "string" && config.apiKey.trim()
        ? config.apiKey.trim()
        : undefined;

  const baseUrl =
    typeof config.base_url === "string" && config.base_url.trim()
      ? config.base_url.trim()
      : typeof config.baseUrl === "string" && config.baseUrl.trim()
        ? config.baseUrl.trim()
        : DEFAULT_APINEX_BASE_URL;

  if (!apiKey) {
    throw new ProviderError(
      "not_connected",
      "APInex API key not found in ~/.config/apinex/config.json.",
    );
  }

  return { apiKey, baseUrl, source: "config" };
}
