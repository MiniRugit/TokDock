import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  consumeChallenge,
  hasRegisteredPasskeys,
  listPasskeys,
  resetPasskeyChallenges,
  storeChallenge,
  validatePasskeyOrigin,
} from "../src/lib/security/passkey";

const TEST_ROOT = join(process.cwd(), ".tokenscope", "test-artifacts");

test("passkey challenges are single-use and expire after TTL", () => {
  resetPasskeyChallenges();
  const now = 1_000_000;
  const id = storeChallenge("register", "challenge-abc", "Touch ID", now);

  assert.equal(consumeChallenge(id, "auth", now), undefined);
  const id2 = storeChallenge("register", "challenge-def", "Touch ID", now);
  const consumed = consumeChallenge(id2, "register", now + 1000);
  assert.equal(consumed?.challenge, "challenge-def");
  assert.equal(consumeChallenge(id2, "register", now + 1000), undefined);

  const expiredId = storeChallenge("auth", "challenge-old", undefined, now);
  assert.equal(
    consumeChallenge(expiredId, "auth", now + 3 * 60 * 1000),
    undefined,
  );
  resetPasskeyChallenges();
});

test("passkey origin validation requires localhost (not 127.0.0.1)", () => {
  assert.throws(
    () =>
      validatePasskeyOrigin(
        new Request("http://127.0.0.1:3000/api/auth/passkey/status", {
          headers: { host: "127.0.0.1:3000" },
        }),
      ),
    /localhost/i,
  );

  const ok = validatePasskeyOrigin(
    new Request("http://localhost:3000/api/auth/passkey/status", {
      headers: { host: "localhost:3000", origin: "http://localhost:3000" },
    }),
  );
  assert.equal(ok.rpID, "localhost");
  assert.equal(ok.origin, "http://localhost:3000");
});

test("passkey store starts empty in isolated data dir", async () => {
  await mkdir(TEST_ROOT, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(TEST_ROOT, "passkey-"));
  const prev = process.env.TOKENSCOPE_DATA_DIR;
  process.env.TOKENSCOPE_DATA_DIR = dir;

  try {
    assert.equal(await hasRegisteredPasskeys(), false);
    assert.deepEqual(await listPasskeys(), []);
  } finally {
    if (prev === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
});
