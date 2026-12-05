import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { extractVerifiedOAuthClientFromText } from "../src/lib/auth/antigravity-oauth";
import {
  deleteOAuthAccount,
  listOAuthAccounts,
  listOAuthAccountSecrets,
  updateOAuthAccountTokens,
  upsertOAuthAccount,
} from "../src/lib/auth/oauth-accounts";
import { resetMasterKeyCache } from "../src/lib/keys/crypto";
import { parseAntigravityQuotaSummary } from "../src/lib/providers/antigravity";

test("oauth-accounts encrypts, deduplicates, updates, and deletes accounts without exposing secrets in metadata", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "tokenscope-oauth-test-"));
  const prevDataDir = process.env.TOKENSCOPE_DATA_DIR;
  const prevMasterKey = process.env.TOKENSCOPE_MASTER_KEY;

  process.env.TOKENSCOPE_DATA_DIR = tempDir;
  process.env.TOKENSCOPE_MASTER_KEY = randomBytes(32).toString("base64");
  resetMasterKeyCache();

  try {
    const first = await upsertOAuthAccount({
      provider: "antigravity",
      label: "Account 1",
      email: "one@example.com",
      accountSubject: "sub-1",
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiryDateSeconds: 2_000_000_000,
    });
    await upsertOAuthAccount({
      provider: "antigravity",
      label: "Account 2",
      email: "two@example.com",
      accountSubject: "sub-2",
      accessToken: "access-2",
      refreshToken: "refresh-2",
      expiryDateSeconds: 2_000_000_000,
    });
    // Upsert with same subject updates existing instead of duplicating
    const updated = await upsertOAuthAccount({
      provider: "antigravity",
      label: "Account 1 Updated",
      email: "one@example.com",
      accountSubject: "sub-1",
      accessToken: "access-1b",
      expiryDateSeconds: 2_000_001_000,
    });
    assert.equal(updated.id, first.id);

    const metadataList = await listOAuthAccounts("antigravity");
    assert.equal(metadataList.length, 2);
    assert.equal(
      "accessToken" in (metadataList[0] as unknown as Record<string, unknown>),
      false,
    );
    assert.equal(
      "refreshToken" in (metadataList[0] as unknown as Record<string, unknown>),
      false,
    );
    assert.equal(metadataList[0].hasRefreshToken, true);

    await updateOAuthAccountTokens(first.id, {
      accessToken: "access-1c",
      expiryDateSeconds: 2_000_002_000,
    });

    const secrets = await listOAuthAccountSecrets("antigravity");
    assert.equal(secrets.length, 2);
    assert.equal(secrets[0].accessToken, "access-1c");
    assert.equal(secrets[0].refreshToken, "refresh-1");

    const deleted = await deleteOAuthAccount(first.id);
    assert.equal(deleted, true);
    assert.equal((await listOAuthAccounts("antigravity")).length, 1);
  } finally {
    resetMasterKeyCache();
    if (prevDataDir === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = prevDataDir;
    if (prevMasterKey === undefined) delete process.env.TOKENSCOPE_MASTER_KEY;
    else process.env.TOKENSCOPE_MASTER_KEY = prevMasterKey;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("parseAntigravityQuotaSummary parses Gemini, Claude/GPT, Argon, and proto3 omitted zero fractions", () => {
  const snapshot = parseAntigravityQuotaSummary(
    {
      groups: [
        {
          displayName: "Gemini",
          buckets: [
            {
              bucketId: "gemini-5h",
              window: "5h",
              displayName: "5h",
              remainingFraction: 0.75,
              resetTime: "2026-12-01T18:00:00Z",
            },
            {
              // proto3 omits remainingFraction when 0.0
              bucketId: "gemini-weekly",
              window: "weekly",
              displayName: "Weekly",
              resetTime: "2026-12-07T00:00:00Z",
            },
          ],
        },
        {
          displayName: "Claude & GPT",
          buckets: [
            {
              bucketId: "claude-5h",
              window: "5h",
              displayName: "5h",
              remainingFraction: 0.5,
              resetTime: "2026-12-01T18:00:00Z",
            },
          ],
        },
        {
          displayName: "Gemini 4 Argon",
          buckets: [
            {
              bucketId: "argon-weekly",
              window: "weekly",
              displayName: "Weekly",
              remainingFraction: 0.9,
              resetTime: "2026-12-07T00:00:00Z",
            },
          ],
        },
      ],
    },
    {
      paidTier: { id: "google-ai-pro", name: "Google AI Pro" },
      cloudaicompanionProject: "projects/test-123",
    },
    {
      accountId: "antigravity-oauth-1",
      label: "user@example.com",
      email: "user@example.com",
      source: "Antigravity Cloud Code",
      credentialSource: "oauth-keychain",
      endpoint: "https://daily-cloudcode-pa.googleapis.com",
      project: "projects/test-123",
    },
  );

  assert.equal(snapshot.status, "ok");
  assert.equal(snapshot.account.plan, "Google AI Pro");
  assert.equal(snapshot.windows.length, 4);
  assert.equal(snapshot.windows[0].usedPercent, 25);
  assert.equal(snapshot.windows[0].kind, "session_5h");
  // proto3 omitted remainingFraction -> 100% used, 0% remaining
  assert.equal(snapshot.windows[1].usedPercent, 100);
  assert.equal(snapshot.windows[1].remainingPercent, 0);
  assert.equal(snapshot.windows[1].kind, "weekly");
  assert.equal(snapshot.windows[2].usedPercent, 50);
  assert.equal(snapshot.windows[3].usedPercent, 10);
});

test("extractVerifiedOAuthClientFromText strips concatenated Go rodata prefixes/suffixes using SHA-256 verification", () => {
  const sampleId =
    "123456789012-" + "abcdefghijklmnop12345678" + ".apps.googleusercontent.com";
  const sampleSecret = "GOCSPX" + "-1234567890abcdefghij12345678";
  const idHash = createHash("sha256").update(sampleId).digest("hex");
  const secretHash = createHash("sha256").update(sampleSecret).digest("hex");

  // Simulate Go .rodata concatenation with leading/trailing adjacent ASCII characters
  const concatenated = `runtime${sampleId}nextstring...${sampleSecret}trailingBytesHere`;
  const extracted = extractVerifiedOAuthClientFromText(
    concatenated,
    idHash,
    new Set([secretHash]),
  );

  assert.equal(extracted.clientId, sampleId);
  assert.equal(extracted.clientSecret, sampleSecret);
});
