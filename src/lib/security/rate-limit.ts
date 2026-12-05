export interface RateLimitPolicy {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAt: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 2_000;
const buckets = new Map<string, Bucket>();

export const RATE_LIMIT_POLICIES = {
  providerRead: { limit: 60, windowMs: 60_000 },
  keysRead: { limit: 120, windowMs: 60_000 },
  keysMutate: { limit: 30, windowMs: 60_000 },
  keyReveal: { limit: 10, windowMs: 60_000 },
  keyProvision: { limit: 10, windowMs: 60_000 },
  keyRemoteAction: { limit: 10, windowMs: 60_000 },
  keyValidation: { limit: 20, windowMs: 60_000 },
  passkeyAuth: { limit: 20, windowMs: 60_000 },
  apiGeneral: { limit: 120, windowMs: 60_000 },
} satisfies Record<string, RateLimitPolicy>;

export function apiRouteCategory(pathname: string, method: string): string {
  if (pathname.startsWith("/api/providers/")) {
    return "providerRead";
  }

  if (pathname.startsWith("/api/auth/passkey/")) {
    return "passkeyAuth";
  }

  if (/^\/api\/keys\/[^/]+\/reveal$/.test(pathname)) {
    return "keyReveal";
  }

  if (/^\/api\/keys\/[^/]+\/(validate|usage)$/.test(pathname)) {
    return "keyValidation";
  }

  if (
    pathname === "/api/keys/provision" ||
    /^\/api\/keys\/[^/]+\/(rotate|revoke)$/.test(pathname)
  ) {
    return "keyProvision";
  }

  if (pathname === "/api/keys" || /^\/api\/keys\/[^/]+$/.test(pathname)) {
    return method === "GET" || method === "HEAD"
      ? "keysRead"
      : "keysMutate";
  }

  return "apiGeneral";
}

export function bucketKeyForApi(
  host: string,
  pathname: string,
  method: string,
): string {
  return `${host.toLowerCase()}:${apiRouteCategory(pathname, method.toUpperCase())}`;
}

export function policyForApi(
  pathname: string,
  method: string,
): RateLimitPolicy {
  const category = apiRouteCategory(pathname, method.toUpperCase()) as keyof typeof RATE_LIMIT_POLICIES;
  return RATE_LIMIT_POLICIES[category] ?? RATE_LIMIT_POLICIES.apiGeneral;
}

export function checkRateLimit(
  key: string,
  policy: RateLimitPolicy,
  now = Date.now(),
): RateLimitResult {
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    pruneBuckets(now);
    const bucket = { count: 1, resetAt: now + policy.windowMs };
    buckets.set(key, bucket);
    return {
      allowed: true,
      limit: policy.limit,
      remaining: policy.limit - 1,
      retryAfterSeconds: 0,
      resetAt: bucket.resetAt,
    };
  }

  if (existing.count >= policy.limit) {
    return {
      allowed: false,
      limit: policy.limit,
      remaining: 0,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000),
      ),
      resetAt: existing.resetAt,
    };
  }

  existing.count += 1;

  return {
    allowed: true,
    limit: policy.limit,
    remaining: policy.limit - existing.count,
    retryAfterSeconds: 0,
    resetAt: existing.resetAt,
  };
}

function pruneBuckets(now: number): void {
  if (buckets.size < MAX_BUCKETS) {
    return;
  }

  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }

  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

export function resetRateLimits(): void {
  buckets.clear();
}
