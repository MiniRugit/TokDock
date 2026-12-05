import { Buffer } from "node:buffer";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function decodeJwtPayload(
  token: string | undefined | null,
): Record<string, unknown> | undefined {
  if (!token) {
    return undefined;
  }

  const parts = token.split(".");

  if (parts.length < 2) {
    return undefined;
  }

  try {
    const payload = Buffer.from(parts[1], "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(payload);

    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}
