import assert from "node:assert/strict";
import { mkdtemp, chmod, mkdir, stat, symlink, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  decryptSecret,
  encryptSecret,
  resetMasterKeyCache,
} from "../src/lib/keys/crypto";
import {
  assertRegularFileNoFollow,
  atomicWritePrivateFile,
  ensurePrivateDir,
  ensurePrivateFile,
  readSmallFileNoFollow,
  writePrivateFileExclusive,
} from "../src/lib/security/fs";
import {
  assertSafeProviderUrl,
  readStreamTextLimited,
  readTextLimited,
  resolveAndValidateHost,
} from "../src/lib/security/outbound";
import {
  bucketKeyForApi,
  checkRateLimit,
  resetRateLimits,
} from "../src/lib/security/rate-limit";
import {
  createPasskeySessionToken,
  createSessionToken,
  hasValidPasskeySession,
  hasValidSession,
  hostnameFromHost,
  isAllowedHost,
  isSafeMethod,
  originMatchesHost,
  sessionCookie,
} from "../src/lib/security/request";
import { redactError, redactSecrets } from "../src/lib/security/redact";

const TEST_ROOT = join(process.cwd(), ".tokenscope", "test-artifacts");

async function makeTempDir(prefix: string): Promise<string> {
  await mkdir(TEST_ROOT, { recursive: true, mode: 0o700 });
  return mkdtemp(join(TEST_ROOT, prefix));
}

test("redacts known secret formats and exact values", () => {
  const secret = "exact-secret-value";
  const value = [
    `key=${secret}`,
    "Authorization: Bearer abc.def-123_456",
    "sk-abcdefgh12345678",
    "xai-abcdefgh12345678",
    "gsk_abcdefgh12345678",
    "AIzaabcdefghijklmnopqrstuv",
    "ya29.abcdefghijklmnop",
    "plaintext:v1:abcdefgh",
    "ghp_abcdefghijklmnopqrst",
    "github_pat_abcdefghijklmnopqrst",
    "AKIAABCDEFGHIJKLMNOP",
    "eyJabcdefghijk.abcdefghijk.abcdefghijk",
  ].join(" ");

  const redacted = redactSecrets(value, [secret]);

  assert.equal(redacted.includes(secret), false);
  assert.equal(redacted.includes("abc.def-123_456"), false);
  assert.equal(redacted.includes("sk-abcdefgh12345678"), false);
  assert.equal(redacted.includes("xai-abcdefgh12345678"), false);
  assert.equal(redacted.includes("gsk_abcdefgh12345678"), false);
  assert.equal(redacted.includes("AIzaabcdefghijklmnopqrstuv"), false);
  assert.equal(redacted.includes("ya29.abcdefghijklmnop"), false);
  assert.equal(redacted.includes("plaintext:v1:abcdefgh"), false);
  assert.equal(redacted.includes("ghp_abcdefghijklmnopqrst"), false);
  assert.equal(redacted.includes("github_pat_abcdefghijklmnopqrst"), false);
  assert.equal(redacted.includes("AKIAABCDEFGHIJKLMNOP"), false);
  assert.equal(redacted.includes("eyJabcdefghijk.abcdefghijk.abcdefghijk"), false);
  assert.ok(redacted.includes("[REDACTED]"));
});

test("redacts errors and caps output", () => {
  assert.equal(redactError(new Error("Bearer token-123456789")), "[REDACTED]");
  assert.equal(redactSecrets("a".repeat(1500)).length, 1000);
});

test("accepts public HTTPS provider URLs", () => {
  assert.equal(
    assertSafeProviderUrl("https://api.openai.com/v1/models").hostname,
    "api.openai.com",
  );
  assert.equal(
    assertSafeProviderUrl("https://openrouter.ai/api/v1").hostname,
    "openrouter.ai",
  );
  assert.equal(
    assertSafeProviderUrl("https://[2001:4860:4860::8888]/").hostname,
    "[2001:4860:4860::8888]",
  );
});

test("rejects unsafe provider URLs", () => {
  const urls = [
    "http://api.openai.com",
    "ftp://api.openai.com",
    "https://user:pass@api.openai.com",
    "https://localhost",
    "https://localhost.",
    "https://api.localhost",
    "https://127.0.0.1",
    "https://2130706433",
    "https://0x7f000001",
    "https://10.0.0.1",
    "https://100.64.0.1",
    "https://169.254.169.254",
    "https://172.16.0.1",
    "https://192.168.1.1",
    "https://0.0.0.0",
    "https://224.0.0.1",
    "https://[::1]",
    "https://[::ffff:127.0.0.1]",
    "https://[fc00::1]",
    "https://[fe80::1]",
    "https://[fec0::1]",
    "https://[ff00::1]",
    "not a url",
  ];

  for (const url of urls) {
    assert.throws(() => assertSafeProviderUrl(url), /./, url);
  }
});

test("limits streamed response bodies", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("123456"));
      controller.close();
    },
  });

  await assert.rejects(() => readStreamTextLimited(stream, 5), /too large/i);
  await assert.rejects(
    () => readTextLimited(new Response("hello", { headers: { "content-length": "10" } }), 5),
    /too large/i,
  );
  assert.equal(await readTextLimited(new Response("hello"), 5), "hello");
  assert.equal(await readTextLimited(new Response(""), 5), "");
});

test("enforces private directory and file permissions", async () => {
  const root = await makeTempDir("security-");

  try {
    const directory = join(root, "nested", "data");
    await ensurePrivateDir(directory);
    assert.equal((await stat(directory)).mode & 0o777, 0o700);

    const file = join(directory, "secret.txt");
    await writePrivateFileExclusive(file, "one");
    assert.equal(await readSmallFileNoFollow(file, 1024), "one");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    await assert.rejects(() => writePrivateFileExclusive(file, "two"));

    await atomicWritePrivateFile(file, "two");
    assert.equal(await readSmallFileNoFollow(file, 1024), "two");
    assert.equal((await stat(file)).mode & 0o777, 0o600);

    await chmod(directory, 0o755);
    await ensurePrivateDir(directory);
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects symlinked secret files", async () => {
  const root = await makeTempDir("security-");

  try {
    const target = join(root, "target.txt");
    const link = join(root, "link.txt");
    await writeFile(target, "secret", { mode: 0o600 });
    await symlink(target, link);

    await assert.rejects(() => readSmallFileNoFollow(link, 1024));
    await assert.rejects(() => assertRegularFileNoFollow(link));
    await assert.rejects(() => ensurePrivateFile(link));

    const realDirectory = join(root, "real-directory");
    const directoryLink = join(root, "directory-link");
    await mkdir(realDirectory);
    await symlink(realDirectory, directoryLink);
    await assert.rejects(() => ensurePrivateDir(directoryLink));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("encrypts and decrypts local secrets", async () => {
  const root = await makeTempDir("crypto-");
  const previousDir = process.env.TOKENSCOPE_DATA_DIR;
  const previousKey = process.env.TOKENSCOPE_MASTER_KEY;
  const previousKeychain = process.env.TOKENSCOPE_KEYCHAIN;
  process.env.TOKENSCOPE_DATA_DIR = root;
  process.env.TOKENSCOPE_KEYCHAIN = "0";
  delete process.env.TOKENSCOPE_MASTER_KEY;
  resetMasterKeyCache();

  try {
    const encrypted = await encryptSecret("fake-secret-123", "key-id");
    assert.equal(encrypted.ciphertext.includes("fake-secret-123"), false);
    assert.equal(await decryptSecret(encrypted, "key-id"), "fake-secret-123");
    await assert.rejects(() => decryptSecret(encrypted, "other-id"));
    assert.equal((await stat(join(root, "master.key"))).mode & 0o777, 0o600);
  } finally {
    if (previousDir === undefined) {
      delete process.env.TOKENSCOPE_DATA_DIR;
    } else {
      process.env.TOKENSCOPE_DATA_DIR = previousDir;
    }
    if (previousKey === undefined) {
      delete process.env.TOKENSCOPE_MASTER_KEY;
    } else {
      process.env.TOKENSCOPE_MASTER_KEY = previousKey;
    }
    if (previousKeychain === undefined) {
      delete process.env.TOKENSCOPE_KEYCHAIN;
    } else {
      process.env.TOKENSCOPE_KEYCHAIN = previousKeychain;
    }
    resetMasterKeyCache();
    await rm(root, { recursive: true, force: true });
  }
});

test("rate limits each bucket independently and reports retry", () => {
  resetRateLimits();
  const policy = { limit: 2, windowMs: 60_000 };
  const now = 1_000_000;

  assert.equal(checkRateLimit("a", policy, now).allowed, true);
  assert.equal(checkRateLimit("a", policy, now).allowed, true);
  const blocked = checkRateLimit("a", policy, now);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds >= 1);
  assert.equal(checkRateLimit("b", policy, now).allowed, true);
  assert.equal(checkRateLimit("a", policy, now + 60_001).allowed, true);
  resetRateLimits();
});

test("validates hosts, origins, methods and session cookies", () => {
  assert.equal(hostnameFromHost("127.0.0.1:3000"), "127.0.0.1");
  assert.equal(hostnameFromHost("[::1]:3000"), "[::1]");
  assert.equal(hostnameFromHost("LOCALHOST.:3000"), "localhost");
  assert.equal(hostnameFromHost(""), undefined);
  assert.equal(isAllowedHost("localhost"), true);
  assert.equal(isAllowedHost("evil.example"), false);
  assert.equal(
    originMatchesHost("http://127.0.0.1:3000", "127.0.0.1:3000"),
    true,
  );
  assert.equal(originMatchesHost("http://evil.example", "127.0.0.1:3000"), false);
  assert.equal(originMatchesHost("not a url", "127.0.0.1:3000"), false);
  assert.equal(isSafeMethod("get"), true);
  assert.equal(isSafeMethod("POST"), false);

  const now = Math.floor(Date.now() / 1000);
  const token = createSessionToken(now);
  assert.equal(hasValidSession(`tokenscope_session=${token}`, now), true);
  assert.equal(hasValidSession(`tokenscope_session=${token}`, now + 7 * 24 * 60 * 60 + 1), false);
  // Reject unsigned / forged tokens even if 43 chars
  assert.equal(hasValidSession(`tokenscope_session=${"a".repeat(43)}`), false);
  assert.equal(hasValidSession(`tokenscope_session=${token}tamper`), false);
  assert.equal(hasValidSession("tokenscope_session=short"), false);
  assert.equal(hasValidSession(null), false);

  const passkeyTok = createPasskeySessionToken(now);
  assert.equal(hasValidPasskeySession(`tokenscope_passkey=${passkeyTok}`, now), true);
  assert.equal(hasValidPasskeySession(`tokenscope_session=${token}`, now), false);

  const cookie = sessionCookie(token, true);
  assert.ok(cookie.includes("HttpOnly"));
  assert.ok(cookie.includes("SameSite=Strict"));
  assert.ok(cookie.includes("Secure"));
  assert.ok(cookie.includes("Max-Age=604800"));
  assert.equal(sessionCookie(token, false).includes("Secure"), false);
});

test("blocks DNS rebinding to private or loopback addresses", async () => {
  await assert.rejects(
    () =>
      resolveAndValidateHost("rebind.example", async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ]),
    /private/i,
  );

  await assert.rejects(
    () =>
      resolveAndValidateHost("rebind-v6.example", async () => [
        { address: "::1", family: 6 },
      ]),
    /private/i,
  );

  const ok = await resolveAndValidateHost("public.example", async () => [
    { address: "93.184.216.34", family: 4 },
  ]);
  assert.equal(ok.length, 1);
  assert.equal(ok[0].address, "93.184.216.34");
});

test("normalizes rate limit bucket keys across dynamic key IDs", () => {
  const k1 = bucketKeyForApi("127.0.0.1:3000", "/api/keys/id-1/reveal", "POST");
  const k2 = bucketKeyForApi("127.0.0.1:3000", "/api/keys/id-2/reveal", "POST");
  assert.equal(k1, k2);
  assert.equal(k1, "127.0.0.1:3000:keyReveal");
});

test("database files are created under configured private root", async () => {
  const root = await makeTempDir("data-");

  try {
    const nested = join(root, "database");
    await mkdir(nested, { recursive: true, mode: 0o755 });
    await ensurePrivateDir(nested);
    assert.equal((await stat(nested)).mode & 0o777, 0o700);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
