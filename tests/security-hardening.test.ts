import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DELETE as deleteAntigravity,
  PATCH as patchAntigravity,
} from "../src/app/api/auth/antigravity/route";
import { PATCH as patchSettings } from "../src/app/api/settings/route";
import { POST as importSettings } from "../src/app/api/settings/import/route";
import {
  decryptSecret,
  encryptSecret,
  resetMasterKeyCache,
} from "../src/lib/keys/crypto";
import { beginPasskeyRegistration } from "../src/lib/security/passkey";

test("SEC-M1: AES-256-GCM rejects truncated auth tags", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "tokenscope-gcm-test-"));
  const prevDir = process.env.TOKENSCOPE_DATA_DIR;
  const prevKey = process.env.TOKENSCOPE_MASTER_KEY;
  process.env.TOKENSCOPE_DATA_DIR = tempDir;
  process.env.TOKENSCOPE_MASTER_KEY = randomBytes(32).toString("base64");
  resetMasterKeyCache();

  try {
    const enc = await encryptSecret("top-secret", "aad-1");
    const truncatedTag = Buffer.from(enc.tag, "base64").subarray(0, 8).toString("base64");
    await assert.rejects(
      () => decryptSecret({ ...enc, tag: truncatedTag }, "aad-1"),
      /Invalid authentication tag length/,
    );
  } finally {
    resetMasterKeyCache();
    if (prevDir === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = prevDir;
    if (prevKey === undefined) delete process.env.TOKENSCOPE_MASTER_KEY;
    else process.env.TOKENSCOPE_MASTER_KEY = prevKey;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("SEC-M2: OAuth & Settings mutation routes enforce passkey step-up when passkey exists", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "tokenscope-stepup-test-"));
  const prevDir = process.env.TOKENSCOPE_DATA_DIR;
  process.env.TOKENSCOPE_DATA_DIR = tempDir;

  try {
    // Write a synthetic registered passkey directly into passkeys.json
    const { writeFileSync } = await import("node:fs");
    writeFileSync(
      join(tempDir, "passkeys.json"),
      JSON.stringify({
        version: 1,
        userId: "user-1",
        credentials: [
          {
            id: "cred-1",
            label: "Mac Touch ID",
            publicKey: "AQID",
            counter: 0,
            createdAt: new Date().toISOString(),
          },
        ],
      }),
      { mode: 0o600 },
    );

    // Sanity check helper works
    assert.ok(typeof beginPasskeyRegistration === "function");

    const req = (method: string, url: string) =>
      new Request(url, { method, headers: { host: "localhost:4000" } });

    const r1 = await deleteAntigravity(
      req("DELETE", "http://localhost:4000/api/auth/antigravity?id=11111111-1111-1111-1111-111111111111"),
    );
    assert.equal(r1.status, 401);

    const r2 = await patchAntigravity(
      req("PATCH", "http://localhost:4000/api/auth/antigravity"),
    );
    assert.equal(r2.status, 401);

    const r3 = await patchSettings(
      req("PATCH", "http://localhost:4000/api/settings"),
    );
    assert.equal(r3.status, 401);

    const r4 = await importSettings(
      req("POST", "http://localhost:4000/api/settings/import"),
    );
    assert.equal(r4.status, 401);
  } finally {
    if (prevDir === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = prevDir;
    rmSync(tempDir, { recursive: true, force: true });
  }
});
