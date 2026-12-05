import { safeHttpsRequest } from "@/lib/security/outbound";
import { ProviderError } from "./types";

const DEFAULT_TIMEOUT_MS = 15_000;

export interface FetchJsonOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export async function fetchJsonWithHeaders<T>(
  url: string,
  options: FetchJsonOptions = {},
): Promise<{ data: T; headers: Headers }> {
  try {
    const response = await safeHttpsRequest(url, {
      method: options.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...options.headers,
      },
      body: options.body,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new ProviderError("auth_expired", `HTTP ${response.status}`);
      }

      if (response.status === 429) {
        throw new ProviderError("rate_limited", `HTTP ${response.status}`);
      }

      throw new ProviderError("error", `HTTP ${response.status}`);
    }

    if (!response.text.trim()) {
      throw new ProviderError("error", "Empty response");
    }

    try {
      return {
        data: JSON.parse(response.text) as T,
        headers: response.headers,
      };
    } catch {
      throw new ProviderError("error", "Invalid JSON response");
    }
  } catch (error) {
    if (error instanceof ProviderError) {
      throw error;
    }

    if (error instanceof Error) {
      if (/timed out/i.test(error.message)) {
        throw new ProviderError("unavailable", "Request timed out");
      }
      if (/too large/i.test(error.message)) {
        throw new ProviderError("error", "Provider response exceeded the size limit");
      }
      if (/Provider|HTTPS|private|loopback|credentials|resolved|redirect/i.test(error.message)) {
        throw new ProviderError("error", error.message);
      }
    }

    throw new ProviderError("unavailable", "Network request failed");
  }
}

export async function fetchJson<T>(
  url: string,
  options: FetchJsonOptions = {},
): Promise<T> {
  const result = await fetchJsonWithHeaders<T>(url, options);
  return result.data;
}
