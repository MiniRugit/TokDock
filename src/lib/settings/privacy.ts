import type { ProviderSnapshot } from "@/lib/providers/types";

const GENERIC_ACCOUNT_LABELS = new Set([
  "local",
  "default",
  "ollama",
  "opencode",
  "opencode zen",
  "opencode zen free",
  "opencode go",
]);

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 0) return "***";
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const maskedLocal =
    local.length <= 2 ? `${local[0]}*` : `${local.slice(0, 2)}***`;
  if (dot <= 0) {
    return `${maskedLocal}@***`;
  }
  const host = domain.slice(0, dot);
  const tld = domain.slice(dot);
  const maskedHost = host.length <= 1 ? "*" : `${host[0]}***`;
  return `${maskedLocal}@${maskedHost}${tld}`;
}

export function maskMoney(formatted: string, privacyMode: boolean): string {
  if (!privacyMode) return formatted;
  const currencyMatch = /^[€$£]/.exec(formatted.trim());
  return currencyMatch ? `${currencyMatch[0]}•••` : "•••";
}

export function maskText(
  text: string,
  privacyMode: boolean,
  fallback = "•••",
): string {
  if (!privacyMode) return text;
  if (text.includes("@")) return maskEmail(text);
  return fallback;
}

export function applyPrivacyMask(snapshot: ProviderSnapshot): ProviderSnapshot {
  const maskedEmail = snapshot.account.email
    ? maskEmail(snapshot.account.email)
    : undefined;
  const rawLabel = snapshot.account.label.trim();
  const maskedLabel = rawLabel.includes("@")
    ? maskEmail(rawLabel)
    : snapshot.provider === "vertexai"
      ? "GCP Project (masked)"
      : GENERIC_ACCOUNT_LABELS.has(rawLabel.toLowerCase())
        ? rawLabel
        : "Account (masked)";

  return {
    ...snapshot,
    account: {
      ...snapshot.account,
      label: maskedLabel,
      email: maskedEmail,
    },
    windows: snapshot.windows.map((w) => ({
      ...w,
      used: w.unit === "usd" ? undefined : w.used,
      limit: w.unit === "usd" ? undefined : w.limit,
      remaining: w.unit === "usd" ? undefined : w.remaining,
      note: w.unit === "usd" ? "Hidden in Privacy Mode" : w.note,
    })),
    raw: {
      ...snapshot.raw,
      privacy_masked: true,
    },
  };
}
