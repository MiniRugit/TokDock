const SECRET_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bxai-[A-Za-z0-9_-]{8,}\b/g,
  /\bgsk_[A-Za-z0-9_-]{8,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bya29\.[0-9A-Za-z_-]{10,}\b/g,
  /\bplaintext:v1:[^\s"']+/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];

export function redactSecrets(
  value: string,
  exactSecrets: string[] = [],
): string {
  let output = value;

  for (const secret of exactSecrets) {
    if (secret.length >= 8) {
      output = output.split(secret).join("[REDACTED]");
    }
  }

  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, "[REDACTED]");
  }

  return output.slice(0, 1000);
}

export function redactError(
  error: unknown,
  exactSecrets: string[] = [],
): string {
  const message =
    error instanceof Error ? error.message : "Unexpected error";

  return redactSecrets(message, exactSecrets);
}
