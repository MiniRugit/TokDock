"use client";

import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";

export interface PasskeySummaryClient {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface PasskeyStatusClient {
  enabled: boolean;
  count: number;
  verified: boolean;
  hostSupported: boolean;
  masterKeyBackend: "env" | "keychain" | "file";
  credentials: PasskeySummaryClient[];
}

export async function fetchPasskeyStatus(): Promise<PasskeyStatusClient> {
  const res = await fetch("/api/auth/passkey/status", { cache: "no-store" });
  if (!res.ok) {
    throw new Error("Failed to fetch passkey status");
  }
  return (await res.json()) as PasskeyStatusClient;
}

export async function registerTouchIdPasskey(
  label = "Mac Touch ID",
): Promise<PasskeySummaryClient> {
  const optRes = await fetch("/api/auth/passkey/register/options", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ label }),
  });
  const optData = (await optRes.json()) as {
    challengeId?: string;
    options?: PublicKeyCredentialCreationOptionsJSON;
    error?: string;
  };
  if (!optRes.ok || !optData.challengeId || !optData.options) {
    throw new Error(optData.error ?? "Failed to start passkey registration");
  }

  const attestation = await startRegistration({
    optionsJSON: optData.options,
  });

  const verifyRes = await fetch("/api/auth/passkey/register/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      challengeId: optData.challengeId,
      response: attestation,
    }),
  });
  const verifyData = (await verifyRes.json()) as {
    verified?: boolean;
    credential?: PasskeySummaryClient;
    error?: string;
  };
  if (!verifyRes.ok || !verifyData.verified || !verifyData.credential) {
    throw new Error(verifyData.error ?? "Passkey registration failed");
  }

  return verifyData.credential;
}

export async function authenticateTouchIdPasskey(): Promise<boolean> {
  const optRes = await fetch("/api/auth/passkey/auth/options", {
    method: "POST",
  });
  const optData = (await optRes.json()) as {
    challengeId?: string;
    options?: PublicKeyCredentialRequestOptionsJSON;
    error?: string;
  };
  if (!optRes.ok || !optData.challengeId || !optData.options) {
    throw new Error(optData.error ?? "Failed to start passkey authentication");
  }

  const assertion = await startAuthentication({
    optionsJSON: optData.options,
  });

  const verifyRes = await fetch("/api/auth/passkey/auth/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      challengeId: optData.challengeId,
      response: assertion,
    }),
  });
  const verifyData = (await verifyRes.json()) as {
    verified?: boolean;
    error?: string;
  };
  if (!verifyRes.ok || !verifyData.verified) {
    throw new Error(verifyData.error ?? "Touch ID verification failed");
  }

  return true;
}

export async function fetchWithPasskeyRetry(
  input: string,
  init?: RequestInit,
): Promise<Response> {
  const first = await fetch(input, init);
  if (first.status !== 401) {
    return first;
  }

  const clone = first.clone();
  const body = (await clone.json().catch(() => null)) as {
    code?: string;
  } | null;

  if (body?.code !== "passkey_required") {
    return first;
  }

  await authenticateTouchIdPasskey();
  return fetch(input, init);
}
