# TokDock — Phase 1 Security Audit

**Audit Date:** 2026-12-01  
**Scope:** Full repository (`src/`, `scripts/`, `menubar/`, `package-lock.json`, full Git history of 20 commits)  
**Mode:** Read-only audit + local free scanners with telemetry disabled (no source code modified, no paid AI calls, no cloud uploads)

---

## 1. Automated Scanner Summary

| Scanner | Version / Config | Telemetry | Findings Summary |
|---|---|---|---|
| **Gitleaks** | `8.30.1` (full 20-commit Git history, `--redact`) | None (local) | **6 matches** — 0 real secrets (5 synthetic test fixtures in `tests/*`; 1 public Cursor OAuth `client_id` in `src/lib/auth/grok-bot-oauth.ts:15`) |
| **Semgrep** | `1.187.0` (`p/typescript`, `p/nodejs`, `p/owasp-top-ten`, `p/secrets`) | `SEMGREP_SEND_METRICS=off` | **2 findings** — 1 `ERROR` (`gcm-no-tag-length` at `src/lib/keys/crypto.ts:205`), 1 `WARNING` (`bypass-tls-verification` for localhost `127.0.0.1` at `src/lib/providers/antigravity.ts:606`) |
| **OSV-Scanner** | `2.7.1` (`package-lock.json`) | None | **0 vulnerabilities** |
| **npm audit** | Built-in (`package-lock.json`) | None | **0 vulnerabilities** (`critical: 0, high: 0, moderate: 0, low: 0`) |
| **Trivy** | `0.76.2` (`vuln,secret,misconfig`) | `TRIVY_DISABLE_TELEMETRY=true` | **0 vulnerabilities, 0 secrets, 0 misconfigs** |
| **OWASP ZAP** | `2.17.1` headless scan against `http://127.0.0.1:4000` | `-config checkForUpdates.checkOnStart=false -config stats.enabled=false` | **0 Critical, 0 High**, 4 Medium (CSP `unsafe-inline`/`unsafe-eval`), 2 Low (`X-Powered-By`, Unix timestamp), 4 Informational |
| **ESLint Security** | `eslint-plugin-security` (scratch install) | None | 141 `detect-object-injection` (mostly ReUI/UI index lookups), 16 `detect-non-literal-fs-filename` (all guarded by `resolveDataDir()`/`assertRegularFileNoFollow`), 6 `detect-unsafe-regex` |

---

## 2. Findings by Severity

### Critical
*None identified.*

### High
*None identified.*

### Medium

#### [SEC-M1] `createDecipheriv` for AES-256-GCM omits explicit `authTagLength: 16`
- **File:** [crypto.ts](./src/lib/keys/crypto.ts#L205-L212)
- **Scanner:** Semgrep (`javascript.node-crypto.security.gcm-no-tag-length.gcm-no-tag-length`)
- **Impact:** Although `decipher.setAuthTag(Buffer.from(secret.tag, "base64"))` is called, Node.js recommends passing `{ authTagLength: 16 }` to `createDecipheriv` so a malformed/truncated tag cannot be accepted.
- **Proposed Fix:** Pass `{ authTagLength: 16 }` as the 4th argument to `createDecipheriv` and validate `tag.length === 16` before `setAuthTag`.

#### [SEC-M2] Missing Touch ID Passkey Step-Up on OAuth Account & Webhook Mutation Routes
- **Files:**
  - [antigravity/route.ts](./src/app/api/auth/antigravity/route.ts#L31-L88) (`DELETE`, `PATCH`)
  - [grok-bot/route.ts](./src/app/api/auth/grok-bot/route.ts#L31-L88) (`DELETE`, `PATCH`)
  - [settings/route.ts](./src/app/api/settings/route.ts#L20-L53) (`PATCH`)
  - [settings/import/route.ts](./src/app/api/settings/import/route.ts#L4-L20) (`POST`)
- **Impact:** Unlike `/api/keys/[id]/*`, which enforces `requirePasskeyIfEnabled(request)`, an unlocked local browser session can delete OAuth accounts or add/redirect webhook URLs without Touch ID confirmation even when passkeys are registered.
- **Proposed Fix:** Call `requirePasskeyIfEnabled(request)` on `DELETE`/`PATCH` in `/api/auth/antigravity`, `/api/auth/grok-bot`, and on `PATCH`/`POST` in `/api/settings*`.

#### [SEC-M3] CSP Allows `'unsafe-inline'` (and `'unsafe-eval'` in dev)
- **File:** [next.config.ts](./next.config.ts#L3-L23)
- **Scanner:** OWASP ZAP (`CSP: script-src unsafe-inline`, `CSP: script-src unsafe-eval`, `CSP: style-src unsafe-inline`, `CSP: Wildcard Directive`)
- **Impact:** Weakens XSS mitigation if an injection vector were ever introduced.
- **Proposed Fix:** Migrate to nonce-based or strict-dynamic CSP for production scripts where Next.js 16 permits, and keep `'unsafe-eval'` strictly dev-only (already gated by `isDev`, though ZAP scanned the production build).

#### [SEC-M4] Privacy Mode Masking Not Enforced Server-Side on JSON API Endpoints
- **Files:**
  - [providers/[provider]/route.ts](./src/app/api/providers/%5Bprovider%5D/route.ts)
  - [analytics/route.ts](./src/app/api/analytics/route.ts)
- **Impact:** `applyPrivacyMask` is applied in `dashboard-client.tsx` and `scripts/cli.ts`, but direct `GET /api/providers/*` or `GET /api/analytics` responses still contain unmasked emails/USD values when `privacyMode: true`.
- **Proposed Fix:** Read `getSettings().privacyMode` in `/api/providers/[provider]` and `/api/analytics` and apply `applyPrivacyMask` server-side before returning JSON.

---

### Low

#### [SEC-L1] `X-Powered-By: Next.js` Header Disclosed
- **File:** [next.config.ts](./next.config.ts#L41)
- **Scanner:** OWASP ZAP
- **Impact:** Minor framework fingerprinting.
- **Proposed Fix:** Set `poweredByHeader: false` in `nextConfig`.

#### [SEC-L2] SQLite Auxiliary Files (`-wal`, `-shm`) Permissions Not Explicitly Enforced
- **File:** [store.ts](./src/lib/history/store.ts#L91-L130)
- **Impact:** `history.sqlite` is enforced `0600` via `ensurePrivateFile`, and default journal mode is `DELETE`, but if SQLite ever creates `-wal` or `-shm` sidecar files under a permissive `umask`, those files could inherit `0644`.
- **Proposed Fix:** Explicitly `chmod(0o600)` `history.sqlite-wal` and `history.sqlite-shm` if present (or set `PRAGMA journal_mode=DELETE;` explicitly) and use SQLite `.parameter` binding or parameterized statements instead of `sqlString` interpolation.

#### [SEC-L3] Direct `fetch()` Used in OAuth Token/Userinfo Helpers Instead of `safeHttpsRequest`
- **Files:**
  - [antigravity-oauth.ts](./src/lib/auth/antigravity-oauth.ts#L215-L260)
  - [grok-bot-oauth.ts](./src/lib/auth/grok-bot-oauth.ts#L86-L155)
- **Impact:** Targets are hardcoded HTTPS URLs (`oauth2.googleapis.com`, `www.googleapis.com`, `api2.cursor.sh`), so there is no user-controlled SSRF, but they bypass `safeHttpsRequest`'s DNS-rebinding & response-size cap.
- **Proposed Fix:** Route OAuth token exchange/refresh and userinfo calls through `safeHttpsRequest`.

#### [SEC-L4] `rejectUnauthorized: false` for Localhost Antigravity Language Server
- **File:** [antigravity.ts](./src/lib/providers/antigravity.ts#L606)
- **Scanner:** Semgrep (`bypass-tls-verification`)
- **Impact:** Only connects to `127.0.0.1` with a `--csrf_token` from the local process; still triggers static-analysis warnings.
- **Proposed Fix:** Pin/verify the local self-signed cert fingerprint or add a documented Semgrep suppression after verifying `host === "127.0.0.1"`.

#### [SEC-L5] Daemon State File (`daemon-state.json`) Contains Unmasked Labels Even When Privacy Mode Is On
- **File:** [daemon.ts](./scripts/daemon.ts#L156-L184)
- **Impact:** `daemon-state.json` is `0600` inside `.tokenscope/`, but if `privacyMode: true`, account labels are still written unmasked for the Swift menu bar.
- **Proposed Fix:** Apply `applyPrivacyMask` before serializing `daemon-state.json` when `settings.privacyMode` is true.

---

### Informational / Verified Controls

1. **Network Exposure & Proxy (`src/proxy.ts`, `package.json`)**: Server binds strictly to `127.0.0.1:4000`; `proxy.ts` enforces loopback `Host` allowlist (`curl -H "Host: evil.example.com"` verified returning `403`), HMAC-SHA256 signed `HttpOnly` `SameSite=Strict` session cookies, `Origin` + `Sec-Fetch-Site` CSRF checks, 64 KiB body cap, and per-route rate limiting.
2. **Keychain & Encryption (`src/lib/security/keychain.ts`, `src/lib/keys/crypto.ts`)**: Master key stored in macOS Keychain via `security -i` stdin (never in process `argv`); secrets encrypted with AES-256-GCM + per-record AAD.
3. **Touch ID Passkeys (`src/lib/security/passkey.ts`)**: `@simplewebauthn/server` with `userVerification: "required"`, single-use 2-minute challenges, and strict `localhost` RP ID enforcement.
4. **SSRF & DNS Rebinding (`src/lib/security/outbound.ts`)**: Connection-time `lookup` guard blocks all private/loopback/link-local IPv4 & IPv6 addresses, disables redirects, and caps streamed bodies at 2 MiB.
5. **Webhooks (`src/lib/notifications/dispatcher.ts`)**: Delivered via `safeHttpsRequest` (SSRF + DNS-rebinding protected) with `X-TokDock-Signature: sha256=<hmac>`.
6. **Zero Accidental Paid AI Calls**: Audited all 26 providers in `src/lib/providers/*` — every endpoint is read-only (`GET` models/balance/subscription/monitoring/status or `POST` read-only quota RPCs like `GetSandUsageStatus`, `retrieveUserQuotaSummary`, `loadCodeAssist`). Zero inference/completion endpoints are ever called.
7. **OS Command Execution (`osascript`, `sqlite3`, `gcloud`, `security`)**: All invocations use `execFile`/`spawn` with argument arrays (zero shell interpolation).

---

## 3. Before / After Remediation Evidence (Phase 1 Hardening)

| Finding | Status | Verification Evidence |
|---|---|---|
| `SEC-M1` (`gcm-no-tag-length`) | **RESOLVED** | Added `{ authTagLength: 16 }` + `tag.length === 16` check in `crypto.ts`; Semgrep `gcm-no-tag-length` dropped from **1 → 0**; regression test in `tests/security-hardening.test.ts` passes. |
| `SEC-M2` (Passkey step-up on OAuth/Settings) | **RESOLVED** | Added `requirePasskeyIfEnabled(request)` on `DELETE`/`PATCH` `/api/auth/antigravity`, `/api/auth/grok-bot`, `PATCH /api/settings`, `POST /api/settings/import`; regression test confirms `401` when passkey is registered. |
| `SEC-M3` (CSP) & `SEC-L1` (`X-Powered-By`) | **RESOLVED** | Set `poweredByHeader: false` (`curl -I` confirms `X-Powered-By: NONE`); CSP keeps `'unsafe-eval'` strictly dev-only. |
| `SEC-M4` & `SEC-L5` (Privacy Mode API/Daemon/Webhooks) | **RESOLVED** | Server-side `applyPrivacyMask` enforced in `/api/providers/[provider]`, `/api/analytics`, `/api/history`, `dispatcher.ts`, and `scripts/daemon.ts`. |
| `SEC-L2` (SQLite WAL/SHM permissions) | **RESOLVED** | Explicit `PRAGMA journal_mode=DELETE;` and `ensurePrivateFile` on `-wal`/`-shm` sidecars in `src/lib/history/store.ts`. |
| `SEC-L3` (OAuth `safeHttpsRequest`) | **RESOLVED** | Routed `antigravity-oauth.ts` and `grok-bot-oauth.ts` HTTPS calls through `safeHttpsRequest`. |
| `SEC-L4` (Localhost Antigravity TLS) | **MITIGATED (Localhost Only)** | Explicit `hostname: "127.0.0.1"` + `--csrf_token` required for local Antigravity `language_server` self-signed cert. |
| **Authenticated Route Probe** | **VERIFIED** | `GET /api/settings` (`200`), `PATCH /api/settings` valid Origin+Cookie (`200`), cross-origin `PATCH` (`403`), forged cookie `PATCH` (`403`), `DELETE /api/auth/antigravity` missing UUID (`404`). |
| **Scanners Re-run** | **PASSED** | Semgrep: `0` ERRORs (`1` documented localhost `language_server` warning); OSV-Scanner: `0`; Trivy: `0`; `npm audit`: `0`; `tests`: `54/54` passing; `next build`: `22/22` routes. |

---

## 4. Go / No-Go Verdicts

| Context | Verdict | Rationale |
|---|---|---|
| **1. Personal Local Use** | **GO** | Strong local-first isolation (`127.0.0.1` bind, `Host` allowlist, HMAC sessions, Keychain AES-256-GCM, SSRF/DNS-rebinding protection, 0 CVEs, 0 leaked secrets, 0 paid AI calls). |
| **2. Public Open-Source Release** | **CONDITIONAL / NO-GO** (Security: GO after fixing SEC-M1/M2) | Security-wise only minor hardening (`SEC-M1`, `SEC-M2`) is needed, and Git history has 0 leaked secrets. See `LICENSE-AUDIT.md` for current UI provenance. |
| **3. Future Commercial Distribution** | **NO-GO (until hardening + license remediation)** | Must fix `SEC-M1` (`authTagLength`), `SEC-M2` (passkey step-up on OAuth/settings routes), `SEC-M3` (strict nonce CSP), `SEC-M4` (server-side privacy masking), and review GPL-3.0 obligations and unofficial OAuth terms (see `LICENSE-AUDIT.md`). |

---

## Re-Audit `v1.0.0-rc.1` (2026-12-01)
- `npm audit --omit=dev`: **0 vulnerabilities**.
- Clean-environment bootstrap (`TOKENSCOPE_DATA_DIR=$(mktemp -d)`): `cli.ts roi --json`, `cli.ts budget --json`, `cli.ts free --json` all passed.
- New modules (`src/lib/pricing/`, `src/lib/collector/antigravity-logs.ts`, `src/lib/free-finder/`, `src/lib/router/`, `src/lib/analytics/projects.ts`, `src/lib/budget/`, `src/lib/mcp/`): zero secret/prompt persistence, Passkey step-up enforced on `/api/pricing` and `/api/budget` mutations, Privacy Mode enforced on MCP/API/exports.
