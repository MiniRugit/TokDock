import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "tokenscope_session";
export const PASSKEY_COOKIE = "tokenscope_passkey";
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
export const PASSKEY_MAX_AGE_SECONDS = 15 * 60;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const TOKEN_PART_PATTERN = /^[A-Za-z0-9_-]+$/;

const globalForSecret = globalThis as typeof globalThis & {
  __tokenscopeSessionSecret?: Buffer;
};

function signingSecret(): Buffer {
  const configured = process.env.TOKENSCOPE_SESSION_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return Buffer.from(configured, "utf8");
  }
  if (!globalForSecret.__tokenscopeSessionSecret) {
    globalForSecret.__tokenscopeSessionSecret = randomBytes(32);
  }
  return globalForSecret.__tokenscopeSessionSecret;
}

function signPayload(payload: string): string {
  return createHmac("sha256", signingSecret())
    .update(payload)
    .digest("base64url");
}

function createSignedToken(
  purpose: "session" | "passkey",
  ttlSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const nonce = randomBytes(24).toString("base64url");
  const exp = nowSeconds + ttlSeconds;
  const payload = `${purpose}.${nonce}.${exp}`;
  const sig = signPayload(payload);
  return `${nonce}.${exp}.${sig}`;
}

function verifySignedToken(
  token: string | undefined,
  purpose: "session" | "passkey",
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!token) {
    return false;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return false;
  }

  const [nonce, expText, sig] = parts;
  if (
    !nonce ||
    nonce.length < 16 ||
    !TOKEN_PART_PATTERN.test(nonce) ||
    !/^\d+$/.test(expText) ||
    !sig ||
    !TOKEN_PART_PATTERN.test(sig)
  ) {
    return false;
  }

  const exp = Number(expText);
  if (!Number.isSafeInteger(exp) || exp <= nowSeconds) {
    return false;
  }

  const expectedSig = signPayload(`${purpose}.${nonce}.${expText}`);
  const actualBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");

  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(actualBuf, expectedBuf);
}

export function createSessionToken(
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  return createSignedToken("session", SESSION_MAX_AGE_SECONDS, nowSeconds);
}

export function createPasskeySessionToken(
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  return createSignedToken("passkey", PASSKEY_MAX_AGE_SECONDS, nowSeconds);
}

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.has(method.toUpperCase());
}

export function hostnameFromHost(host: string): string | undefined {
  const normalized = host.trim().toLowerCase();

  if (!normalized) {
    return undefined;
  }

  if (normalized.startsWith("[")) {
    const end = normalized.indexOf("]");
    return end > 1 ? normalized.slice(0, end + 1) : undefined;
  }

  const hostname = normalized.split(":")[0].replace(/\.$/, "");

  return hostname || undefined;
}

export function isAllowedHost(hostname: string): boolean {
  if (LOOPBACK_HOSTS.has(hostname)) {
    return true;
  }

  const configured = process.env.TOKENSCOPE_ALLOWED_HOSTS?.split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  return configured?.includes(hostname) ?? false;
}

export function originMatchesHost(origin: string, host: string): boolean {
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === host.trim().toLowerCase();
  } catch {
    return false;
  }
}

export function cookieValue(
  cookieHeader: string | null,
  name: string,
): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }

  for (const part of cookieHeader.split(";")) {
    const index = part.indexOf("=");

    if (index < 0) {
      continue;
    }

    if (part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }

  return undefined;
}

export function hasValidSession(
  cookieHeader: string | null,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const value = cookieValue(cookieHeader, SESSION_COOKIE);
  return verifySignedToken(value, "session", nowSeconds);
}

export function hasValidPasskeySession(
  cookieHeader: string | null,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const value = cookieValue(cookieHeader, PASSKEY_COOKIE);
  return verifySignedToken(value, "passkey", nowSeconds);
}

export function sessionCookie(value: string, secure: boolean): string {
  const attributes = [
    `${SESSION_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ];

  if (secure) {
    attributes.push("Secure");
  }

  return attributes.join("; ");
}

export function passkeyCookie(value: string, secure: boolean): string {
  const attributes = [
    `${PASSKEY_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${PASSKEY_MAX_AGE_SECONDS}`,
  ];

  if (secure) {
    attributes.push("Secure");
  }

  return attributes.join("; ");
}

export function requestProtocolIsHttps(headers: Headers): boolean {
  const forwarded = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();

  return forwarded === "https";
}
