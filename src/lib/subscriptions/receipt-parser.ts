import { inflateSync } from "node:zlib";
import type { ProviderId } from "@/lib/providers/types";
import type { BillingCycle, SubscriptionCurrency } from "./store";

export interface ParsedReceiptDraft {
  provider?: ProviderId;
  planName?: string;
  pricePaid?: number;
  listPrice?: number;
  renewalPrice?: number;
  currency: SubscriptionCurrency;
  taxVatPercent?: number;
  billingCycle: BillingCycle;
  paidAt?: string;
  isTrial: boolean;
  confidence: "high" | "medium" | "low";
  extractedTextPreview: string;
  notes: string[];
}

const PROVIDER_PATTERNS: Array<{ provider: ProviderId; re: RegExp; defaultPlan: string }> = [
  { provider: "codex", re: /\b(openai|chatgpt\s+plus|chatgpt\s+pro|codex)\b/i, defaultPlan: "ChatGPT Plus" },
  { provider: "claude", re: /\b(anthropic|claude\s+pro|claude\s+max)\b/i, defaultPlan: "Claude Pro" },
  { provider: "antigravity", re: /\b(google\s+one|google\s+ai\s+pro|antigravity|gemini\s+advanced)\b/i, defaultPlan: "Google AI Pro" },
  { provider: "cursor", re: /\bcursor\b/i, defaultPlan: "Cursor Pro" },
  { provider: "grok-bot", re: /\b(xai|supergrok|grok|x\s+premium)\b/i, defaultPlan: "SuperGrok" },
  { provider: "copilot", re: /\b(github\s+copilot|copilot\s+pro)\b/i, defaultPlan: "Copilot Pro" },
  { provider: "windsurf", re: /\b(windsurf|codeium)\b/i, defaultPlan: "Windsurf Pro" },
  { provider: "opencode-go", re: /\bopencode\s+go\b/i, defaultPlan: "OpenCode Go" },
];

/**
 * Extracts readable ASCII/UTF-8 text from .txt, .eml, or .pdf buffers locally
 * without external binaries or network calls.
 */
export function extractReceiptText(buffer: Buffer, filename = ""): string {
  const lower = filename.toLowerCase();
  const isPdf = lower.endsWith(".pdf") || buffer.subarray(0, 5).toString("latin1") === "%PDF-";
  if (!isPdf) {
    return buffer.toString("utf8").replace(/\r\n/g, "\n");
  }

  const raw = buffer.toString("latin1");
  const chunks: string[] = [];

  // Extract uncompressed PDF literal strings (...) and try FlateDecode streams
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], "latin1");
    let decoded = match[1];
    try {
      decoded = inflateSync(streamBytes).toString("latin1");
    } catch {
      // Stream may already be uncompressed
    }
    const textTokens = decoded.match(/\(([^()\\]{2,200})\)/g);
    if (textTokens) {
      for (const tok of textTokens) {
        chunks.push(tok.slice(1, -1));
      }
    }
  }

  if (chunks.length === 0) {
    const fallback = raw.match(/\(([^()\\]{3,200})\)/g) ?? [];
    for (const tok of fallback) chunks.push(tok.slice(1, -1));
  }

  return chunks.join(" ").replace(/\s+/g, " ").trim();
}

function parseAmountToken(raw: string): number | undefined {
  const cleaned = raw.replace(/\s+/g, "").replace(",", ".");
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 && n <= 100_000 ? Number(n.toFixed(2)) : undefined;
}

export function parseLocalReceipt(
  buffer: Buffer,
  filename = "",
): ParsedReceiptDraft {
  const text = extractReceiptText(buffer, filename);
  const notes: string[] = [];

  let provider: ProviderId | undefined;
  let planName: string | undefined;
  for (const p of PROVIDER_PATTERNS) {
    if (p.re.test(text)) {
      provider = p.provider;
      planName = p.defaultPlan;
      break;
    }
  }

  // Currency detection
  let currency: SubscriptionCurrency = "USD";
  if (/€|\bEUR\b/i.test(text)) currency = "EUR";
  else if (/£|\bGBP\b/i.test(text)) currency = "GBP";
  else if (/\$|\bUSD\b/i.test(text)) currency = "USD";

  // Total / Amount Paid detection
  const totalMatches = [
    ...text.matchAll(
      /(?:total(?:\s+paid)?|amount\s+paid|charged|totale(?:\s+pagato)?|importo)\s*[:\-]?\s*(?:€|\$|£|EUR|USD|GBP)?\s*(\d{1,5}(?:[.,]\d{1,2})?)/gi,
    ),
  ];
  const symbolMatches = [
    ...text.matchAll(/(?:€|\$|£)\s*(\d{1,5}(?:[.,]\d{1,2})?)/g),
    ...text.matchAll(/(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:EUR|USD|GBP)\b/gi),
  ];

  let pricePaid: number | undefined;
  if (totalMatches.length > 0) {
    pricePaid = parseAmountToken(totalMatches[totalMatches.length - 1][1]);
  } else if (symbolMatches.length > 0) {
    const nums = symbolMatches
      .map((m) => parseAmountToken(m[1]))
      .filter((n): n is number => n !== undefined);
    if (nums.length > 0) pricePaid = Math.max(...nums);
  }

  // VAT / Tax %
  let taxVatPercent: number | undefined;
  const vatMatch = /(?:VAT|IVA|Tax)\s*(?:\(|@)?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i.exec(text);
  if (vatMatch) {
    taxVatPercent = parseAmountToken(vatMatch[1]);
  }

  // Billing cycle & trial
  const isTrial = /\b(free\s+trial|trial\s+period|prova\s+gratuita)\b/i.test(text);
  const billingCycle: BillingCycle = isTrial
    ? "trial"
    : /\b(annual|yearly|per\s+year|\/yr|annuale)\b/i.test(text)
      ? "yearly"
      : "monthly";

  // Date ISO extraction
  let paidAt: string | undefined;
  const isoMatch = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(text);
  if (isoMatch) {
    paidAt = `${isoMatch[1]}T12:00:00.000Z`;
  }

  if (pricePaid === undefined) {
    notes.push("Could not detect exact total amount; please enter Price Paid manually.");
  }
  if (!provider) {
    notes.push("Could not identify provider from receipt text; please select it manually.");
  }

  const confidence: ParsedReceiptDraft["confidence"] =
    provider && pricePaid !== undefined
      ? "high"
      : provider || pricePaid !== undefined
        ? "medium"
        : "low";

  return {
    provider,
    planName,
    pricePaid,
    currency,
    taxVatPercent,
    billingCycle,
    paidAt,
    isTrial,
    confidence,
    extractedTextPreview: text.slice(0, 400),
    notes,
  };
}
