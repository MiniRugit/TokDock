import { constants } from "node:fs";
import {
  mkdir,
  open,
  rename,
  rm,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomBytes } from "node:crypto";

const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;

export function resolveDataDir(): string {
  return resolve(
    /* turbopackIgnore: true */
    process.env.TOKENSCOPE_DATA_DIR?.trim() || ".tokenscope",
  );
}

export async function ensurePrivateDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });

  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);

  try {
    const info = await handle.stat();

    if (!info.isDirectory()) {
      throw new Error(`${path} must be a directory`);
    }

    await handle.chmod(0o700);
  } finally {
    await handle.close();
  }
}

export async function assertRegularFileNoFollow(path: string): Promise<void> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);

  try {
    const info = await handle.stat();

    if (!info.isFile()) {
      throw new Error(`${path} must be a regular file`);
    }
  } finally {
    await handle.close();
  }
}

export async function readSmallFileNoFollow(
  path: string,
  maxBytes = DEFAULT_MAX_FILE_BYTES,
): Promise<string> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);

  try {
    const info = await handle.stat();

    if (!info.isFile()) {
      throw new Error(`${path} must be a regular file`);
    }

    if (info.size > maxBytes) {
      throw new Error(`${path} is too large`);
    }

    return await handle.readFile({ encoding: "utf8" });
  } finally {
    await handle.close();
  }
}

export async function readBinaryFileNoFollow(
  path: string,
  maxBytes = DEFAULT_MAX_FILE_BYTES,
): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);

  try {
    const info = await handle.stat();

    if (!info.isFile()) {
      throw new Error(`${path} must be a regular file`);
    }

    if (info.size > maxBytes) {
      throw new Error(`${path} is too large`);
    }

    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function ensurePrivateFile(path: string): Promise<void> {
  let handle;

  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }

  try {
    const info = await handle.stat();

    if (!info.isFile()) {
      throw new Error(`${path} must be a regular file`);
    }

    await handle.chmod(0o600);
  } finally {
    await handle.close();
  }
}

export async function writePrivateFileExclusive(
  path: string,
  data: string | Buffer,
): Promise<void> {
  const handle = await open(
    path,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600,
  );

  try {
    await handle.writeFile(data);
    await handle.sync();
    await handle.chmod(0o600);
  } finally {
    await handle.close();
  }
}

export async function atomicWritePrivateFile(
  path: string,
  data: string,
): Promise<void> {
  const directory = dirname(path);
  await ensurePrivateDir(directory);
  const temp = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;

  try {
    await writePrivateFileExclusive(temp, data);
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
