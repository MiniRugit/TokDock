import { providerDeadline } from "@/lib/providers/deadline";
import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

export const MAX_PROVIDER_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;

export type HostLookupFn = (hostname: string) => Promise<LookupAddress[]>;

function privateIpv4(hostname: string): boolean {
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
    return false;
  }

  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

function privateIpv6(hostname: string): boolean {
  const value = hostname.toLowerCase();

  if (value === "::" || value === "::1") {
    return true;
  }

  if (value.startsWith("::ffff:")) {
    const mapped = value.slice("::ffff:".length);

    if (mapped.includes(".")) {
      return privateIpv4(mapped);
    }

    const groups = mapped.split(":");
    const high = Number.parseInt(groups.at(-2) ?? "", 16);
    const low = Number.parseInt(groups.at(-1) ?? "", 16);

    if (Number.isInteger(high) && Number.isInteger(low)) {
      const dotted = [
        (high >> 8) & 0xff,
        high & 0xff,
        (low >> 8) & 0xff,
        low & 0xff,
      ].join(".");
      return privateIpv4(dotted);
    }
  }

  return (
    value.startsWith("fc") ||
    value.startsWith("fd") ||
    value.startsWith("fe8") ||
    value.startsWith("fe9") ||
    value.startsWith("fea") ||
    value.startsWith("feb") ||
    value.startsWith("fec") ||
    value.startsWith("fed") ||
    value.startsWith("fee") ||
    value.startsWith("fef") ||
    value.startsWith("ff")
  );
}

export function isPublicIpAddress(ip: string): boolean {
  const normalized = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const version = isIP(normalized);
  if (version === 4) {
    return !privateIpv4(normalized);
  }
  if (version === 6) {
    return !privateIpv6(normalized);
  }
  return false;
}

export function assertSafeProviderUrl(raw: string): URL {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new Error("Provider endpoint is not a valid URL");
  }

  if (url.protocol !== "https:") {
    throw new Error("Provider requests require HTTPS");
  }

  if (url.username || url.password) {
    throw new Error("Provider endpoints must not contain credentials");
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const address = hostname.replace(/^\[|\]$/g, "");

  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    address === "::1"
  ) {
    throw new Error("Provider endpoints must not target loopback hosts");
  }

  const version = isIP(address);

  if (
    (version === 4 && privateIpv4(address)) ||
    (version === 6 && privateIpv6(address))
  ) {
    throw new Error("Provider endpoints must not target private addresses");
  }

  return url;
}

export async function resolveAndValidateHost(
  hostname: string,
  lookupFn: HostLookupFn = (host) =>
    dnsLookup(host, { all: true, verbatim: true }),
): Promise<LookupAddress[]> {
  const normalized = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const version = isIP(normalized);

  if (version === 4 || version === 6) {
    if (!isPublicIpAddress(normalized)) {
      throw new Error("Provider endpoints must not target private addresses");
    }
    return [{ address: normalized, family: version }];
  }

  const addresses = await lookupFn(normalized);
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error("Provider hostname could not be resolved");
  }

  for (const entry of addresses) {
    if (!isPublicIpAddress(entry.address)) {
      throw new Error(
        "Provider endpoints must not resolve to private addresses",
      );
    }
  }

  return addresses;
}

export interface SafeHttpsOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  lookupFn?: HostLookupFn;
}

export interface SafeHttpsResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  text: string;
}

export async function safeHttpsRequest(
  rawUrl: string,
  options: SafeHttpsOptions = {},
): Promise<SafeHttpsResponse> {
  const url = assertSafeProviderUrl(rawUrl);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_PROVIDER_BODY_BYTES;
  const method = (options.method ?? "GET").toUpperCase();

  return new Promise<SafeHttpsResponse>((resolve, reject) => {
    let settled = false;
    const finish = (err: unknown, value?: SafeHttpsResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        reject(err);
      } else if (value) {
        resolve(value);
      }
    };

    const req = httpsRequest(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method,
        signal: providerDeadline.getStore(),
        headers: options.headers,
        servername:
          isIP(url.hostname.replace(/^\[|\]$/g, "")) === 0
            ? url.hostname
            : undefined,
        lookup: (hostname, lookupOptions, callback) => {
          void resolveAndValidateHost(hostname, options.lookupFn)
            .then((addresses) => {
              const requestedFamily =
                typeof lookupOptions === "object" && lookupOptions !== null
                  ? lookupOptions.family
                  : undefined;
              const filtered =
                requestedFamily === 4 || requestedFamily === 6
                  ? addresses.filter((entry) => entry.family === requestedFamily)
                  : addresses;
              const selected = filtered.length > 0 ? filtered : addresses;

              if (
                typeof lookupOptions === "object" &&
                lookupOptions !== null &&
                lookupOptions.all
              ) {
                callback(null, selected);
              } else {
                const first = selected[0];
                callback(null, first.address, first.family);
              }
            })
            .catch((error: unknown) => {
              const err =
                error instanceof Error
                  ? error
                  : new Error("Provider DNS validation failed");
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (callback as any)(err);
            });
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;

        if (status >= 300 && status < 400) {
          res.destroy();
          req.destroy();
          finish(new Error("Provider redirects are not allowed"));
          return;
        }

        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > maxBytes) {
          res.destroy();
          req.destroy();
          finish(new Error("Provider response is too large"));
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;

        res.on("data", (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > maxBytes) {
            res.destroy();
            req.destroy();
            finish(new Error("Provider response is too large"));
            return;
          }
          chunks.push(chunk);
        });

        res.on("end", () => {
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) {
              for (const item of value) {
                responseHeaders.append(key, item);
              }
            } else if (typeof value === "string") {
              responseHeaders.set(key, value);
            }
          }

          finish(undefined, {
            status,
            ok: status >= 200 && status < 300,
            headers: responseHeaders,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });

        res.on("error", (err) => {
          finish(err);
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy(new Error("Request timed out"));
      finish(new Error("Request timed out"));
    }, timeoutMs);

    req.on("error", (err) => {
      finish(err);
    });

    if (options.body !== undefined) {
      req.write(options.body);
    }

    req.end();
  });
}

export async function readStreamTextLimited(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      total += value.byteLength;

      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Provider response is too large");
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(bytes);
}

export async function readTextLimited(
  response: Response,
  maxBytes = MAX_PROVIDER_BODY_BYTES,
): Promise<string> {
  const declared = Number(response.headers.get("content-length"));

  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error("Provider response is too large");
  }

  if (!response.body) {
    return "";
  }

  return readStreamTextLimited(response.body, maxBytes);
}
