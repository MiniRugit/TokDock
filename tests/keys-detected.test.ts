import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { NextRequest } from "next/server";
import { POST as POST_DETECTED } from "../src/app/api/keys/detected/route";
import { listDetectedLocalCredentials } from "../src/lib/keys/detected";

let tempRoot = "";
let previousDataDir: string | undefined;
let previousGroqKey: string | undefined;

beforeEach(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tokenscope-keys-det-"));
  previousDataDir = process.env.TOKENSCOPE_DATA_DIR;
  previousGroqKey = process.env.GROQ_API_KEY;
  process.env.TOKENSCOPE_DATA_DIR = path.join(tempRoot, "data");
  fs.mkdirSync(process.env.TOKENSCOPE_DATA_DIR, { recursive: true });
});

afterEach(() => {
  if (previousDataDir === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
  else process.env.TOKENSCOPE_DATA_DIR = previousDataDir;
  if (previousGroqKey === undefined) delete process.env.GROQ_API_KEY;
  else process.env.GROQ_API_KEY = previousGroqKey;
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test("Detected credentials never expose raw secrets and import route enforces passkey", async () => {
  const sentinelSecret = "gsk_super_secret_test_value_12345";
  process.env.GROQ_API_KEY = sentinelSecret;

  const detected = await listDetectedLocalCredentials();
  const serialized = JSON.stringify(detected);
  assert.equal(serialized.includes(sentinelSecret), false);
  assert.equal(
    detected.detectedApiAccounts.some(
      (d) => d.envVarName === "GROQ_API_KEY" && d.canImportToVault,
    ),
    true,
  );

  // Register a passkey and confirm POST /api/keys/detected returns 401 without session
  fs.writeFileSync(
    path.join(process.env.TOKENSCOPE_DATA_DIR!, "passkeys.json"),
    JSON.stringify({
      version: 1,
      userId: "user-keys-det",
      credentials: [
        {
          id: "cred-1",
          label: "Touch ID",
          publicKey: "AQID",
          counter: 0,
          createdAt: new Date().toISOString(),
        },
      ],
    }),
    { mode: 0o600 },
  );

  const req = new NextRequest("http://localhost:4000/api/keys/detected", {
    method: "POST",
    body: JSON.stringify({ envVarName: "GROQ_API_KEY" }),
    headers: { "content-type": "application/json" },
  });
  const res = await POST_DETECTED(req);
  assert.equal(res.status, 401);
});
