import { randomBytes, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  atomicWritePrivateFile,
  ensurePrivateDir,
  ensurePrivateFile,
  readSmallFileNoFollow,
  resolveDataDir,
} from "./fs";
import { hostnameFromHost } from "./request";

export interface StoredPasskey {
  id: string;
  label: string;
  publicKey: string; // base64url
  counter: number;
  transports?: AuthenticatorTransport[];
  createdAt: string;
  lastUsedAt?: string;
}

export interface PasskeySummary {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

interface PasskeyStoreFile {
  version: 1;
  userId: string;
  credentials: StoredPasskey[];
}

interface PendingChallenge {
  challenge: string;
  kind: "register" | "auth";
  label?: string;
  expiresAt: number;
}

const CHALLENGE_TTL_MS = 2 * 60 * 1000;
const RP_NAME = "TokenScope";
const RP_ID = "localhost";

const globalChallenges = globalThis as typeof globalThis & {
  __tokenscopePasskeyChallenges?: Map<string, PendingChallenge>;
};

function challengeStore(): Map<string, PendingChallenge> {
  if (!globalChallenges.__tokenscopePasskeyChallenges) {
    globalChallenges.__tokenscopePasskeyChallenges = new Map();
  }
  return globalChallenges.__tokenscopePasskeyChallenges;
}

function passkeyStorePath(): string {
  return join(resolveDataDir(), "passkeys.json");
}

function isStoredPasskey(value: unknown): value is StoredPasskey {
  if (typeof value !== "object" || value === null) return false;
  const item = value as StoredPasskey;
  return (
    typeof item.id === "string" &&
    typeof item.label === "string" &&
    typeof item.publicKey === "string" &&
    typeof item.counter === "number" &&
    typeof item.createdAt === "string"
  );
}

async function readStore(): Promise<PasskeyStoreFile> {
  const path = passkeyStorePath();
  await ensurePrivateDir(dirname(path));
  await ensurePrivateFile(path);

  try {
    const raw = await readSmallFileNoFollow(path, 1024 * 1024);
    const parsed = JSON.parse(raw) as PasskeyStoreFile;
    if (
      parsed.version !== 1 ||
      typeof parsed.userId !== "string" ||
      !Array.isArray(parsed.credentials)
    ) {
      throw new Error("Invalid passkey store format");
    }
    return {
      version: 1,
      userId: parsed.userId,
      credentials: parsed.credentials.filter(isStoredPasskey),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        version: 1,
        userId: randomBytes(16).toString("base64url"),
        credentials: [],
      };
    }
    throw error;
  }
}

async function writeStore(store: PasskeyStoreFile): Promise<void> {
  await atomicWritePrivateFile(
    passkeyStorePath(),
    `${JSON.stringify(store, null, 2)}\n`,
  );
}

function pruneChallenges(now = Date.now()): void {
  const map = challengeStore();
  for (const [id, entry] of map) {
    if (entry.expiresAt <= now) {
      map.delete(id);
    }
  }
}

export function storeChallenge(
  kind: "register" | "auth",
  challenge: string,
  label?: string,
  now = Date.now(),
): string {
  pruneChallenges(now);
  const id = randomUUID();
  challengeStore().set(id, {
    challenge,
    kind,
    label,
    expiresAt: now + CHALLENGE_TTL_MS,
  });
  return id;
}

export function consumeChallenge(
  challengeId: string,
  kind: "register" | "auth",
  now = Date.now(),
): PendingChallenge | undefined {
  const map = challengeStore();
  const entry = map.get(challengeId);
  map.delete(challengeId);
  if (!entry || entry.kind !== kind || entry.expiresAt <= now) {
    return undefined;
  }
  return entry;
}

export function resetPasskeyChallenges(): void {
  challengeStore().clear();
}

export function validatePasskeyOrigin(request: Request): {
  rpID: string;
  origin: string;
} {
  const hostHeader = request.headers.get("host") ?? "localhost:3000";
  const hostname = hostnameFromHost(hostHeader);

  if (hostname !== "localhost") {
    throw new Error(
      "Mac Touch ID passkeys require http://localhost (browsers do not allow WebAuthn on 127.0.0.1).",
    );
  }

  const originHeader = request.headers.get("origin");
  const origin = originHeader?.trim() || `http://${hostHeader}`;
  return { rpID: RP_ID, origin };
}

export async function listPasskeys(): Promise<PasskeySummary[]> {
  const store = await readStore();
  return store.credentials.map(({ id, label, createdAt, lastUsedAt }) => ({
    id,
    label,
    createdAt,
    lastUsedAt,
  }));
}

export async function hasRegisteredPasskeys(): Promise<boolean> {
  const store = await readStore();
  return store.credentials.length > 0;
}

export async function beginPasskeyRegistration(
  request: Request,
  label = "Mac Touch ID",
) {
  validatePasskeyOrigin(request);
  const store = await readStore();

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: RP_ID,
    userName: "local@tokenscope",
    userID: Buffer.from(store.userId, "utf8"),
    attestationType: "none",
    excludeCredentials: store.credentials.map((cred) => ({
      id: cred.id,
      transports: cred.transports,
    })),
    authenticatorSelection: {
      authenticatorAttachment: "platform",
      userVerification: "required",
      residentKey: "preferred",
    },
  });

  const challengeId = storeChallenge(
    "register",
    options.challenge,
    label.trim() || "Mac Touch ID",
  );

  return { challengeId, options };
}

export async function completePasskeyRegistration(
  request: Request,
  challengeId: string,
  response: RegistrationResponseJSON,
): Promise<PasskeySummary> {
  const { origin, rpID } = validatePasskeyOrigin(request);
  const pending = consumeChallenge(challengeId, "register");
  if (!pending) {
    throw new Error("Passkey registration challenge expired or invalid");
  }

  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });

  if (!verification.verified || !verification.registrationInfo) {
    throw new Error("Passkey registration verification failed");
  }

  const { credential } = verification.registrationInfo;
  const store = await readStore();
  const now = new Date().toISOString();
  const entry: StoredPasskey = {
    id: credential.id,
    label: pending.label ?? "Mac Touch ID",
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    transports: credential.transports as AuthenticatorTransport[] | undefined,
    createdAt: now,
  };

  store.credentials.push(entry);
  await writeStore(store);

  return {
    id: entry.id,
    label: entry.label,
    createdAt: entry.createdAt,
  };
}

export async function beginPasskeyAuthentication(request: Request) {
  validatePasskeyOrigin(request);
  const store = await readStore();
  if (store.credentials.length === 0) {
    throw new Error("No passkeys registered");
  }

  const options = await generateAuthenticationOptions({
    rpID: RP_ID,
    userVerification: "required",
    allowCredentials: store.credentials.map((cred) => ({
      id: cred.id,
      transports: cred.transports,
    })),
  });

  const challengeId = storeChallenge("auth", options.challenge);
  return { challengeId, options };
}

export async function completePasskeyAuthentication(
  request: Request,
  challengeId: string,
  response: AuthenticationResponseJSON,
): Promise<PasskeySummary> {
  const { origin, rpID } = validatePasskeyOrigin(request);
  const pending = consumeChallenge(challengeId, "auth");
  if (!pending) {
    throw new Error("Passkey authentication challenge expired or invalid");
  }

  const store = await readStore();
  const cred = store.credentials.find((item) => item.id === response.id);
  if (!cred) {
    throw new Error("Passkey credential not recognized");
  }

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: pending.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: {
      id: cred.id,
      publicKey: new Uint8Array(Buffer.from(cred.publicKey, "base64url")),
      counter: cred.counter,
      transports: cred.transports,
    },
  });

  if (!verification.verified) {
    throw new Error("Passkey authentication failed");
  }

  cred.counter = verification.authenticationInfo.newCounter;
  cred.lastUsedAt = new Date().toISOString();
  await writeStore(store);

  return {
    id: cred.id,
    label: cred.label,
    createdAt: cred.createdAt,
    lastUsedAt: cred.lastUsedAt,
  };
}

export async function deletePasskey(id: string): Promise<boolean> {
  const store = await readStore();
  const next = store.credentials.filter((item) => item.id !== id);
  if (next.length === store.credentials.length) {
    return false;
  }
  store.credentials = next;
  await writeStore(store);
  return true;
}
