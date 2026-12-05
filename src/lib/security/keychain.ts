import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const KEYCHAIN_SERVICE = "com.tokenscope.master-key";
export const KEYCHAIN_ACCOUNT = "master-key";
const KEY_BYTES = 32;

export function isKeychainEnabled(): boolean {
  return (
    process.platform === "darwin" &&
    process.env.TOKENSCOPE_KEYCHAIN !== "0" &&
    !process.env.TOKENSCOPE_DATA_DIR?.trim()
  );
}

export async function readKeychainMasterKey(): Promise<Buffer | undefined> {
  if (!isKeychainEnabled()) {
    return undefined;
  }

  try {
    const { stdout } = await execFileAsync(
      "security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"],
      { timeout: 5_000, maxBuffer: 64 * 1024 },
    );
    const decoded = Buffer.from(stdout.trim(), "base64");
    if (decoded.length !== KEY_BYTES) {
      throw new Error("Keychain master key must be 32 bytes");
    }
    return decoded;
  } catch (error) {
    const err = error as { code?: number | string; message?: string; stderr?: string };
    const message = `${err.message ?? ""} ${err.stderr ?? ""}`;
    if (String(err.code) === "44" || /could not be found|SecKeychainSearchCopyNext/i.test(message)) {
      return undefined;
    }
    throw error;
  }
}

export async function writeKeychainMasterKey(key: Buffer): Promise<void> {
  if (key.length !== KEY_BYTES) {
    throw new Error("Master key must be exactly 32 bytes");
  }

  const encoded = key.toString("base64");
  // Pass secret via stdin to `security -i` so it never appears in process argv.
  const command = `add-generic-password -U -s "${KEYCHAIN_SERVICE}" -a "${KEYCHAIN_ACCOUNT}" -w "${encoded}"\n`;

  await new Promise<void>((resolve, reject) => {
    const child = spawn("security", ["-i"], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Keychain write timed out"));
    }, 5_000);

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Keychain write failed (exit ${code ?? "unknown"}): ${stderr.trim()}`));
      }
    });

    child.stdin.write(command);
    child.stdin.end();
  });
}
