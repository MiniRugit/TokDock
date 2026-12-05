import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { open as openFile, readFile } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import { safeHttpsRequest } from "@/lib/security/outbound";
import {
  type OAuthAccountMetadata,
  type OAuthAccountSecret,
  updateOAuthAccountTokens,
  upsertOAuthAccount,
} from "./oauth-accounts";

const execFileAsync = promisify(execFile);

export interface AntigravityOAuthConfig {
  clientId: string;
  clientSecret: string;
  scopes: string[];
  source: "env" | "app_main" | "language_server";
}

const DEFAULT_SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/experimentsandconfigs",
  "https://www.googleapis.com/auth/aicode",
  "openid",
];

const APP_ROOT = "/Applications/Antigravity.app/Contents/Resources/app";
const LANGUAGE_SERVER_BIN =
  "/Applications/Antigravity.app/Contents/Resources/bin/language_server";

const SCAN_CHUNK_BYTES = 1024 * 1024;
const SCAN_OVERLAP_BYTES = 256;
const STRICT_CLIENT_ID_PATTERN =
  /([0-9]{10,15}-[a-z0-9]{20,40}\.apps\.googleusercontent\.com)/g;
const CLIENT_ID_VALID_RE =
  /^[0-9]{10,15}-[a-z0-9]{20,40}\.apps\.googleusercontent\.com$/;
const CLIENT_SECRET_PREFIX_PATTERN = /(GOCSPX-[A-Za-z0-9_-]{20,45})/g;

// Public SHA-256 hashes from agy-auth (MIT) to pinpoint exact boundaries in
// concatenated Go .rodata strings without embedding any secret in the repo.
const CONSUMER_CLIENT_ID_HASH =
  "bf00c418024ba6bf606ccdc37120976e41bc429dd1d46ecf16a729aa532626ea";
const CONSUMER_CLIENT_SECRET_HASHES = new Set([
  "1d2f041093fd95aa8995a038c711d50a7960da09a505381c09a745d6ad0ecc60",
  "23d89fc5fbce73ed5b9e0cf0ca786bd0eb1bcdff8f65d03dc022d299ad2234b6",
]);

let cachedConfig: AntigravityOAuthConfig | undefined;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function extractVerifiedOAuthClientFromText(
  text: string,
  expectedIdHash = CONSUMER_CLIENT_ID_HASH,
  expectedSecretHashes: Set<string> = CONSUMER_CLIENT_SECRET_HASHES,
): { clientId?: string; clientSecret?: string } {
  let clientId: string | undefined;
  let clientSecret: string | undefined;

  for (const match of text.matchAll(STRICT_CLIENT_ID_PATTERN)) {
    const candidate = match[1];
    if (sha256Hex(candidate) === expectedIdHash) {
      clientId = candidate;
      break;
    }
  }

  for (const match of text.matchAll(CLIENT_SECRET_PREFIX_PATTERN)) {
    const raw = match[1];
    // Go .rodata concatenates adjacent strings without null terminators; try
    // exact slice lengths starting from standard 35-char GOCSPX secrets.
    for (let len = 27; len <= raw.length; len += 1) {
      const candidate = raw.slice(0, len);
      if (expectedSecretHashes.has(sha256Hex(candidate))) {
        clientSecret = candidate;
        break;
      }
    }
    if (clientSecret) break;
  }

  return { clientId, clientSecret };
}

async function scanBinaryForOAuthClient(
  filePath: string,
): Promise<{ clientId: string; clientSecret: string } | undefined> {
  let handle;
  try {
    handle = await openFile(filePath, "r");
  } catch {
    return undefined;
  }

  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size > 512 * 1024 * 1024) {
      return undefined;
    }

    const buffer = Buffer.allocUnsafe(SCAN_CHUNK_BYTES + SCAN_OVERLAP_BYTES);
    let offset = 0;
    let carry = "";
    let verifiedId: string | undefined;
    let verifiedSecret: string | undefined;

    while (offset < stats.size) {
      const { bytesRead } = await handle.read(
        buffer,
        0,
        SCAN_CHUNK_BYTES,
        offset,
      );
      if (bytesRead === 0) break;

      const text = carry + buffer.subarray(0, bytesRead).toString("latin1");
      const found = extractVerifiedOAuthClientFromText(text);
      if (found.clientId) verifiedId = found.clientId;
      if (found.clientSecret) verifiedSecret = found.clientSecret;

      if (verifiedId && verifiedSecret) {
        return { clientId: verifiedId, clientSecret: verifiedSecret };
      }

      carry = text.slice(-SCAN_OVERLAP_BYTES);
      offset += bytesRead;
    }
  } finally {
    await handle.close();
  }

  return undefined;
}

export async function discoverAntigravityOAuthConfig(): Promise<AntigravityOAuthConfig> {
  const envClientId = process.env.ANTIGRAVITY_OAUTH_CLIENT_ID?.trim();
  const envClientSecret = process.env.ANTIGRAVITY_OAUTH_CLIENT_SECRET?.trim();
  if (envClientId && envClientSecret) {
    if (!CLIENT_ID_VALID_RE.test(envClientId)) {
      throw new Error(
        "ANTIGRAVITY_OAUTH_CLIENT_ID is not a valid Google OAuth client ID.",
      );
    }
    return {
      clientId: envClientId,
      clientSecret: envClientSecret,
      scopes: DEFAULT_SCOPES,
      source: "env",
    };
  }

  if (cachedConfig) {
    return cachedConfig;
  }

  try {
    const mainJs = await readFile(join(APP_ROOT, "out", "main.js"), "utf8");
    const block = mainJs.match(/common\/oauthClient\.js[\s\S]{0,2400}/)?.[0];
    const clientId = block?.match(
      /"([0-9]{10,15}-[a-z0-9]{20,40}\.apps\.googleusercontent\.com)"/,
    )?.[1];
    const clientSecret = block?.match(/"(GOCSPX-[A-Za-z0-9_-]{20,40})"/)?.[1];
    const scopes = [
      ...(block ?? "").matchAll(
        /"(https:\/\/www\.googleapis\.com\/auth\/[\w.-]+)"/g,
      ),
    ].map((m) => m[1]);

    if (clientId && clientSecret && CLIENT_ID_VALID_RE.test(clientId)) {
      cachedConfig = {
        clientId,
        clientSecret,
        scopes:
          scopes.length > 0
            ? [...new Set([...scopes, "openid"])]
            : DEFAULT_SCOPES,
        source: "app_main",
      };
      return cachedConfig;
    }
  } catch {
    // Antigravity.app may package main.js inside app.asar; fall back to binary scan.
  }

  const fromBinary = await scanBinaryForOAuthClient(LANGUAGE_SERVER_BIN);
  if (fromBinary) {
    cachedConfig = {
      ...fromBinary,
      scopes: DEFAULT_SCOPES,
      source: "language_server",
    };
    return cachedConfig;
  }

  throw new Error(
    "Antigravity OAuth client configuration not found. Set ANTIGRAVITY_OAUTH_CLIENT_ID and ANTIGRAVITY_OAUTH_CLIENT_SECRET or install Antigravity.app.",
  );
}

async function googleTokenRequest(
  params: Record<string, string>,
): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiryDateSeconds: number;
}> {
  const res = await safeHttpsRequest("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    timeoutMs: 20_000,
  });

  if (!res.ok) {
    throw new Error(`Google OAuth token endpoint returned HTTP ${res.status}.`);
  }

  const data = JSON.parse(res.text) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };

  if (!data.access_token || !Number.isFinite(data.expires_in)) {
    throw new Error("Google OAuth did not return a valid access token.");
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiryDateSeconds: Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
  };
}

async function fetchGoogleUserInfo(accessToken: string): Promise<{
  id: string;
  email: string;
  name?: string;
}> {
  const res = await safeHttpsRequest("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    timeoutMs: 15_000,
  });

  if (!res.ok) {
    throw new Error(`Google userinfo returned HTTP ${res.status}.`);
  }

  const data = JSON.parse(res.text) as {
    id?: string;
    email?: string;
    name?: string;
  };

  if (!data.id || !data.email) {
    throw new Error("Google userinfo did not return account id and email.");
  }

  return { id: data.id, email: data.email, name: data.name };
}

async function openBrowserUrl(url: string): Promise<void> {
  try {
    if (process.platform === "darwin") {
      await execFileAsync("open", [url], { timeout: 5_000 });
    } else if (process.platform === "linux") {
      await execFileAsync("xdg-open", [url], { timeout: 5_000 });
    }
  } catch {
    // Caller also logs the URL so the user can open it manually.
  }
}

export async function startAntigravityPkceLogin(options: {
  label?: string;
  loginHint?: string;
  timeoutMs?: number;
  onAuthUrl?: (url: string) => void;
} = {}): Promise<OAuthAccountMetadata> {
  const config = await discoverAntigravityOAuthConfig();
  const state = randomBytes(32).toString("hex");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  let complete!: (code: string) => void;
  let fail!: (error: Error) => void;
  const codePromise = new Promise<string>((resolve, reject) => {
    complete = resolve;
    fail = reject;
  });
  codePromise.catch(() => {});

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method !== "GET" || reqUrl.pathname !== "/oauth-callback") {
      res.writeHead(404).end("Not found");
      return;
    }
    if (reqUrl.searchParams.get("state") !== state) {
      res.writeHead(400).end("Invalid OAuth state.");
      return;
    }
    if (reqUrl.searchParams.has("error")) {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end("Sign-in cancelled. You can close this tab.");
      fail(new Error("Google sign-in was cancelled."));
      return;
    }
    const code = reqUrl.searchParams.get("code");
    if (!code) {
      res.writeHead(400).end("Missing authorization code.");
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end("Antigravity account connected to TokenScope. You can close this tab.");
    complete(code);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Could not bind local OAuth callback port.");
  }

  const redirectUri = `http://localhost:${address.port}/oauth-callback`;
  const timeoutMs =
    options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 180_000;
  const timer = setTimeout(
    () => fail(new Error("Antigravity OAuth sign-in timed out.")),
    timeoutMs,
  );

  try {
    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    const params: Record<string, string> = {
      client_id: config.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: config.scopes.join(" "),
      access_type: "offline",
      prompt: "consent select_account",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    };
    if (options.loginHint?.trim()) {
      params.login_hint = options.loginHint.trim();
    }
    authUrl.search = new URLSearchParams(params).toString();

    options.onAuthUrl?.(authUrl.toString());
    await openBrowserUrl(authUrl.toString());

    const code = await codePromise;
    const tokens = await googleTokenRequest({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    });

    if (!tokens.refreshToken) {
      throw new Error(
        "Google did not return a refresh token; reconnect with consent prompt.",
      );
    }

    const user = await fetchGoogleUserInfo(tokens.accessToken);
    return upsertOAuthAccount({
      provider: "antigravity",
      label: options.label?.trim() || user.email,
      email: user.email,
      accountSubject: user.id,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiryDateSeconds: tokens.expiryDateSeconds,
      metadata: {
        name: user.name ?? user.email,
      },
    });
  } finally {
    clearTimeout(timer);
    server.closeAllConnections();
    server.close();
  }
}

export async function refreshAntigravityToken(
  account: OAuthAccountSecret,
  forceRefresh = false,
): Promise<string> {
  if (
    !forceRefresh &&
    account.expiryDateSeconds &&
    account.expiryDateSeconds * 1000 > Date.now() + 60_000
  ) {
    return account.accessToken;
  }

  if (!account.refreshToken) {
    throw new Error(
      `Antigravity account ${account.email ?? account.label} has no refresh token; reconnect it.`,
    );
  }

  const config = await discoverAntigravityOAuthConfig();
  const refreshed = await googleTokenRequest({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "refresh_token",
    refresh_token: account.refreshToken,
  });

  await updateOAuthAccountTokens(account.id, {
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken ?? account.refreshToken,
    expiryDateSeconds: refreshed.expiryDateSeconds,
  });

  return refreshed.accessToken;
}
