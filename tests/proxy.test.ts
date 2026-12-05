import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import { resetRateLimits } from "../src/lib/security/rate-limit";
import { createSessionToken } from "../src/lib/security/request";

function makeRequest(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
  } = {},
): NextRequest {
  return new NextRequest(url, {
    method: init.method ?? "GET",
    headers: init.headers,
  });
}

test("proxy rejects non-loopback hosts", () => {
  resetRateLimits();
  const res = proxy(
    makeRequest("http://evil.example/api/keys", {
      headers: { host: "evil.example" },
    }),
  );
  assert.equal(res.status, 403);
});

test("proxy issues signed session cookie on document GET but not on API GET", () => {
  resetRateLimits();
  const docRes = proxy(
    makeRequest("http://127.0.0.1:3000/", {
      headers: { host: "127.0.0.1:3000" },
    }),
  );
  assert.equal(docRes.status, 200);
  const setCookie = docRes.headers.get("set-cookie") ?? "";
  assert.ok(setCookie.includes("tokenscope_session="));

  const apiRes = proxy(
    makeRequest("http://127.0.0.1:3000/api/keys", {
      headers: { host: "127.0.0.1:3000" },
    }),
  );
  assert.equal(apiRes.status, 200);
  assert.equal(apiRes.headers.get("set-cookie"), null);
});

test("proxy blocks cross-site API requests and forged session cookies", () => {
  resetRateLimits();
  const crossSite = proxy(
    makeRequest("http://127.0.0.1:3000/api/keys", {
      headers: {
        host: "127.0.0.1:3000",
        "sec-fetch-site": "cross-site",
      },
    }),
  );
  assert.equal(crossSite.status, 403);

  const forgedCookie = proxy(
    makeRequest("http://127.0.0.1:3000/api/keys", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: `tokenscope_session=${"a".repeat(43)}`,
      },
    }),
  );
  assert.equal(forgedCookie.status, 403);

  const missingOriginNoSameSite = proxy(
    makeRequest("http://127.0.0.1:3000/api/keys", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        cookie: `tokenscope_session=${createSessionToken()}`,
      },
    }),
  );
  assert.equal(missingOriginNoSameSite.status, 403);

  const valid = proxy(
    makeRequest("http://127.0.0.1:3000/api/keys", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: `tokenscope_session=${createSessionToken()}`,
      },
    }),
  );
  assert.equal(valid.status, 200);
});

test("proxy enforces 64 KiB body cap and normalized rate limits", () => {
  resetRateLimits();
  const session = createSessionToken();

  const tooBig = proxy(
    makeRequest("http://127.0.0.1:3000/api/keys", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        "content-length": String(65 * 1024),
        cookie: `tokenscope_session=${session}`,
      },
    }),
  );
  assert.equal(tooBig.status, 413);

  // Reveal limit is 10/min; varying key IDs must still hit 429 on the 11th call.
  for (let i = 0; i < 10; i += 1) {
    const res = proxy(
      makeRequest(`http://127.0.0.1:3000/api/keys/key-${i}/reveal`, {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          cookie: `tokenscope_session=${session}`,
        },
      }),
    );
    assert.equal(res.status, 200);
  }

  const blocked = proxy(
    makeRequest("http://127.0.0.1:3000/api/keys/key-11/reveal", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
        cookie: `tokenscope_session=${session}`,
      },
    }),
  );
  assert.equal(blocked.status, 429);
  resetRateLimits();
});
