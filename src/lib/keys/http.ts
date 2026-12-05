import { safeHttpsRequest } from "@/lib/security/outbound";

export interface KeyHttpResponse {
  status: number;
  ok: boolean;
  data: unknown;
  text: string;
}

export interface KeyHttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export async function keyRequest(
  url: string,
  options: KeyHttpOptions = {},
): Promise<KeyHttpResponse> {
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

    let data: unknown = null;
    if (response.text.trim()) {
      try {
        data = JSON.parse(response.text) as unknown;
      } catch {
        data = null;
      }
    }

    return {
      status: response.status,
      ok: response.ok,
      data,
      text: response.text,
    };
  } catch (error) {
    if (error instanceof Error) {
      if (/timed out/i.test(error.message)) {
        throw new Error("Request timed out");
      }
      if (/too large/i.test(error.message)) {
        throw new Error("Provider response exceeded the size limit");
      }
      if (/Provider|HTTPS|private|loopback|credentials|resolved|redirect/i.test(error.message)) {
        throw error;
      }
    }
    throw new Error("Network request failed");
  }
}

export function errorMessage(response: KeyHttpResponse): string {
  if (typeof response.data === "object" && response.data !== null) {
    const data = response.data as Record<string, unknown>;
    const message =
      data.message ?? data.error ?? data.detail ?? data.error_description;
    if (typeof message === "string" && message.trim()) {
      return message.trim().slice(0, 300);
    }
  }
  const text = response.text.trim();
  return text ? text.slice(0, 300) : `HTTP ${response.status}`;
}
