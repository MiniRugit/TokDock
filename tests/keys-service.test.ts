import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { resetMasterKeyCache } from "../src/lib/keys/crypto";
import {
  createKey,
  getKeySummary,
  listKeySummaries,
  removeKey,
  revealKey,
  rotateKey,
  updateKeyLabel,
} from "../src/lib/keys/service";

const TEST_ROOT = join(process.cwd(), ".tokenscope", "test-artifacts");

test("keys service CRUD, in-place rotation with lastRotatedAt, and management role validation", async () => {
  await mkdir(TEST_ROOT, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(TEST_ROOT, "keys-svc-"));
  const prevDir = process.env.TOKENSCOPE_DATA_DIR;
  const prevKeychain = process.env.TOKENSCOPE_KEYCHAIN;
  process.env.TOKENSCOPE_DATA_DIR = dir;
  process.env.TOKENSCOPE_KEYCHAIN = "0";
  resetMasterKeyCache();

  try {
    const created = await createKey({
      provider: "deepseek",
      label: "DeepSeek Primary",
      secret: "sk-initial-secret-1234",
    });
    assert.equal(created.lastRotatedAt, undefined);

    const list = await listKeySummaries();
    assert.equal(list.length, 1);

    const updated = await updateKeyLabel(created.id, "DeepSeek Main");
    assert.equal(updated.label, "DeepSeek Main");

    const rotated = await rotateKey(
      created.id,
      undefined,
      "sk-rotated-secret-5678",
    );
    assert.ok(rotated.key.lastRotatedAt);
    assert.notEqual(rotated.key.fingerprint, created.fingerprint);

    const revealed = await revealKey(created.id);
    assert.equal(revealed.secret, "sk-rotated-secret-5678");

    // Management role allowed for OpenAI/Anthropic/xAI/OpenRouter, rejected for DeepSeek
    const openaiAdmin = await createKey({
      provider: "openai",
      label: "OpenAI Org Admin",
      secret: "sk-admin-test-1234",
      role: "management",
    });
    assert.equal(openaiAdmin.role, "management");

    await assert.rejects(
      () =>
        createKey({
          provider: "deepseek",
          label: "Invalid Mgmt",
          secret: "sk-123",
          role: "management",
        }),
      /Management\/Admin keys/,
    );

    assert.equal(await removeKey(created.id), true);
    await assert.rejects(() => getKeySummary(created.id), /not found/i);
  } finally {
    if (prevDir === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = prevDir;
    if (prevKeychain === undefined) delete process.env.TOKENSCOPE_KEYCHAIN;
    else process.env.TOKENSCOPE_KEYCHAIN = prevKeychain;
    resetMasterKeyCache();
    await rm(dir, { recursive: true, force: true });
  }
});
