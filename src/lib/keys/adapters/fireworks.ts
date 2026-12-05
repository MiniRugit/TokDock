import { FIREWORKS_MODELS_URL } from "@/lib/providers/fireworks";
import { errorMessage, keyRequest } from "../http";
import type { KeyValidationResult, ProviderKeyAdapter } from "../types";

function auth(secret: string): Record<string, string> {
  return { Authorization: `Bearer ${secret}` };
}

async function validate(secret: string): Promise<KeyValidationResult> {
  const checkedAt = new Date().toISOString();
  const response = await keyRequest(FIREWORKS_MODELS_URL, {
    headers: auth(secret),
  });
  if ([400, 401, 403].includes(response.status)) {
    return { status: "invalid", checkedAt, message: errorMessage(response) };
  }
  if (!response.ok) {
    return { status: "error", checkedAt, message: errorMessage(response) };
  }
  return { status: "valid", checkedAt, message: "Fireworks AI key is valid" };
}

export const fireworksAdapter: ProviderKeyAdapter = {
  provider: "fireworks",
  name: "Fireworks AI",
  capabilities: {
    create: false,
    revoke: false,
    rotate: false,
    validate: true,
    usage: false,
  },
  validate,
};
