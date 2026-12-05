import { homedir } from "node:os";
import { join } from "node:path";
import { readSmallFileNoFollow } from "@/lib/security/fs";
import { ProviderError } from "../types";

export interface GroqCredentials {
  apiKey: string;
  source: "env" | "config";
}

export function groqConfigPath(): string {
  return join(homedir(), ".config", "groq", "config.json");
}

export async function readGroqCredentials(): Promise<GroqCredentials> {
  const envKey = process.env.GROQ_API_KEY?.trim();

  if (envKey) {
    return { apiKey: envKey, source: "env" };
  }

  let raw: string;

  try {
    raw = await readSmallFileNoFollow(groqConfigPath(), 512 * 1024);
  } catch {
    throw new ProviderError(
      "not_connected",
      "Groq API key not found; set GROQ_API_KEY or add a Groq key in /keys",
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
    throw new ProviderError("error", "Groq config file is malformed");
  }

  const apiKey =
    typeof config.api_key === "string" && config.api_key.trim()
      ? config.api_key.trim()
      : typeof config.apiKey === "string" && config.apiKey.trim()
        ? config.apiKey.trim()
        : undefined;

  if (!apiKey) {
    throw new ProviderError(
      "not_connected",
      "Groq API key not found; set GROQ_API_KEY or add a Groq key in /keys",
    );
  }

  return { apiKey, source: "config" };
}
