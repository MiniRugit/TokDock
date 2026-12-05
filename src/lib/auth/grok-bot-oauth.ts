import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { decodeJwtPayload } from "@/lib/providers/jwt";
import { safeHttpsRequest } from "@/lib/security/outbound";
import {
  type OAuthAccountMetadata,
  type OAuthAccountSecret,
  updateOAuthAccountTokens,
  upsertOAuthAccount,
} from "./oauth-accounts";

const execFileAsync = promisify(execFile);

const CURSOR_BACKEND = "https://api2.cursor.sh";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function openBrowserUrl(url: string): Promise<void> {
  try {
    if (process.platform === "darwin") {
      await execFileAsync("open", [url], { timeout: 5_000 });
    } else if (process.platform === "linux") {
      await execFileAsync("xdg-open", [url], { timeout: 5_000 });
    }
  } catch {
    // Caller also prints the URL so the user can open it manually.
  }
}

function jwtMetadata(token: string): {
  email?: string;
  sub?: string;
  exp?: number;
} {
  const payload = decodeJwtPayload(token);
  if (!payload) return {};
  return {
    email:
      typeof payload.email === "string" && payload.email.trim()
        ? payload.email.trim()
        : undefined,
    sub:
      typeof payload.sub === "string" && payload.sub.trim()
        ? payload.sub.trim()
        : undefined,
    exp:
      typeof payload.exp === "number" && Number.isFinite(payload.exp)
        ? payload.exp
        : undefined,
  };
}

export function needsGrokBotTokenRefresh(
  accessToken: string,
  expiryDateSeconds?: number,
  nowMs = Date.now(),
): boolean {
  const exp = expiryDateSeconds ?? jwtMetadata(accessToken).exp;
  if (!exp) return false;
  return exp * 1000 - nowMs < 5 * 60 * 1000;
}

export async function startGrokBotPkceLogin(options: {
  label?: string;
  timeoutMs?: number;
  onAuthUrl?: (url: string) => void;
} = {}): Promise<OAuthAccountMetadata> {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const uuid = randomUUID();
  const url = `https://cursor.com/loginDeepControl?challenge=${challenge}&uuid=${uuid}&mode=login&redirectTarget=cli`;

  options.onAuthUrl?.(url);
  await openBrowserUrl(url);

  const timeoutMs =
    options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 180_000;
  const deadline = Date.now() + timeoutMs;

  let attempt = 0;
  while (Date.now() < deadline) {
    try {
      const res = await safeHttpsRequest(
        `${CURSOR_BACKEND}/auth/poll?uuid=${encodeURIComponent(uuid)}&verifier=${encodeURIComponent(verifier)}`,
        {
          headers: { "Content-Type": "application/json" },
          timeoutMs: 10_000,
        },
      );
      if (res.ok) {
        const data = JSON.parse(res.text) as {
          accessToken?: string;
          refreshToken?: string;
        };
        if (data.accessToken) {
          const info = jwtMetadata(data.accessToken);
          return upsertOAuthAccount({
            provider: "grok-bot",
            label:
              options.label?.trim() ||
              info.email ||
              info.sub?.slice(0, 12) ||
              "Grok Bot",
            email: info.email,
            accountSubject: info.sub,
            accessToken: data.accessToken,
            refreshToken: data.refreshToken,
            expiryDateSeconds: info.exp,
          });
        }
      }
    } catch {
      // Poll until timeout.
    }

    const waitMs = Math.min(1000 * 1.2 ** attempt, 5000);
    attempt += 1;
    await sleep(waitMs);
  }

  throw new Error("Grok Bot browser sign-in timed out.");
}

export async function refreshGrokBotToken(
  account: OAuthAccountSecret,
  forceRefresh = false,
): Promise<string> {
  if (
    !forceRefresh &&
    !needsGrokBotTokenRefresh(account.accessToken, account.expiryDateSeconds)
  ) {
    return account.accessToken;
  }

  if (!account.refreshToken) {
    throw new Error(
      `Grok Bot account ${account.email ?? account.label} has no refresh token; reconnect via browser PKCE.`,
    );
  }

  const clientId = process.env.CURSOR_OAUTH_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error("Set CURSOR_OAUTH_CLIENT_ID to refresh a Cursor-backed Grok Bot session.");
  }

  const res = await safeHttpsRequest(`${CURSOR_BACKEND}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      grant_type: "refresh_token",
      refresh_token: account.refreshToken,
    }),
    timeoutMs: 15_000,
  });

  if (!res.ok) {
    throw new Error(`Grok Bot token refresh returned HTTP ${res.status}.`);
  }

  const data = JSON.parse(res.text) as {
    access_token?: string;
    refresh_token?: string;
  };
  if (!data.access_token) {
    throw new Error("Grok Bot token refresh did not return access_token.");
  }

  const info = jwtMetadata(data.access_token);
  await updateOAuthAccountTokens(account.id, {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? account.refreshToken,
    expiryDateSeconds: info.exp,
  });

  return data.access_token;
}
