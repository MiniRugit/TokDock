import { NextResponse } from "next/server";
import { readStreamTextLimited } from "@/lib/security/outbound";
import { hasRegisteredPasskeys } from "@/lib/security/passkey";
import { redactSecrets } from "@/lib/security/redact";
import { hasValidPasskeySession } from "@/lib/security/request";

const MAX_BODY_BYTES = 64 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidKeyId(id: string): boolean {
  return UUID_PATTERN.test(id);
}

export async function requirePasskeyIfEnabled(
  request: Request,
): Promise<NextResponse | undefined> {
  if (!(await hasRegisteredPasskeys())) {
    return undefined;
  }

  if (hasValidPasskeySession(request.headers.get("cookie"))) {
    return undefined;
  }

  return json(
    {
      error: "Touch ID passkey verification required",
      code: "passkey_required",
    },
    { status: 401 },
  );
}

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export function json(data: unknown, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, {
    ...init,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(init?.headers ?? {}),
    },
  });
}

export function errorResponse(message: string, status = 400): NextResponse {
  return json({ error: redactSecrets(message) }, { status });
}

export function errorMessage(error: unknown): string {
  return redactSecrets(
    error instanceof Error ? error.message : "Unexpected error",
  );
}

export function errorStatus(error: unknown, fallback = 400): number {
  return error instanceof HttpError ? error.status : fallback;
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length"));

  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new HttpError(413, "Request body is too large");
  }

  if (!request.body) {
    return undefined;
  }

  let text: string;

  try {
    text = await readStreamTextLimited(request.body, MAX_BODY_BYTES);
  } catch {
    throw new HttpError(413, "Request body is too large");
  }

  if (!text.trim()) {
    return undefined;
  }

  const contentType = request.headers.get("content-type") ?? "";

  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Content-Type must be application/json");
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
}
