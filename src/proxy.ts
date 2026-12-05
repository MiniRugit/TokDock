import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  bucketKeyForApi,
  checkRateLimit,
  policyForApi,
} from "@/lib/security/rate-limit";
import {
  createSessionToken,
  hasValidSession,
  hostnameFromHost,
  isAllowedHost,
  isSafeMethod,
  originMatchesHost,
  sessionCookie,
} from "@/lib/security/request";

const MAX_BODY_BYTES = 64 * 1024;

function securityHeaders(): Record<string, string> {
  return {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
    "cross-origin-resource-policy": "same-origin",
  };
}

function applyHeaders(response: NextResponse): NextResponse {
  for (const [name, value] of Object.entries(securityHeaders())) {
    response.headers.set(name, value);
  }

  return response;
}

function deny(
  message: string,
  status = 403,
  extraHeaders?: Record<string, string>,
): NextResponse {
  return applyHeaders(
    NextResponse.json(
      { error: message },
      {
        status,
        headers: extraHeaders,
      },
    ),
  );
}

function nextWithSession(value: string, secure: boolean): NextResponse {
  const response = applyHeaders(NextResponse.next());
  response.headers.append("set-cookie", sessionCookie(value, secure));
  return response;
}

export function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? request.nextUrl.host;
  const hostname = hostnameFromHost(host);

  if (!hostname || !isAllowedHost(hostname)) {
    return deny("TokenScope is restricted to configured loopback hosts");
  }

  const pathname = request.nextUrl.pathname;
  const isApi = pathname.startsWith("/api/");
  const method = request.method.toUpperCase();
  const unsafeApi = isApi && !isSafeMethod(method);
  const cookieHeader = request.headers.get("cookie");
  const validSession = hasValidSession(cookieHeader);

  if (isApi) {
    const site = request.headers.get("sec-fetch-site");

    if (site === "cross-site") {
      return deny("Cross-site requests are not allowed");
    }

    const policy = policyForApi(pathname, method);
    const limit = checkRateLimit(bucketKeyForApi(host, pathname, method), policy);

    if (!limit.allowed) {
      return deny("Too many requests", 429, {
        "retry-after": String(limit.retryAfterSeconds),
        "x-ratelimit-limit": String(limit.limit),
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(Math.ceil(limit.resetAt / 1000)),
      });
    }

    if (unsafeApi) {
      const origin = request.headers.get("origin");

      if (origin !== null) {
        if (!originMatchesHost(origin, host)) {
          return deny("Origin is not allowed");
        }
      } else if (site !== "same-origin") {
        return deny("Origin or same-origin fetch metadata is required");
      }

      const contentLength = Number(request.headers.get("content-length"));

      if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        return deny("Request body is too large", 413);
      }

      if (!validSession) {
        return deny(
          "Missing local browser session; open TokenScope before using the API",
        );
      }
    }
  }

  // Only issue session cookies on safe non-API document requests, never on /api/*.
  if (!isApi && isSafeMethod(method) && !validSession) {
    return nextWithSession(
      createSessionToken(),
      request.nextUrl.protocol === "https:",
    );
  }

  return applyHeaders(NextResponse.next());
}

export const config = {
  matcher: "/((?!_next|favicon\\.ico).*)",
};
