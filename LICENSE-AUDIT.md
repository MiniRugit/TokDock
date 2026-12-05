# TokDock — Phase 2 License & Legal Audit

**Audit Date:** 2026-12-01  
**Project License:** `GPL-3.0-or-later` (`package.json`)  
**Mode:** Read-only license, dependency, attribution, and Terms-of-Service audit.

---

## 1. `onWatch` (GPL-3.0) Code Provenance & Copyleft Analysis

`onWatch` (`https://github.com/onllm-dev/onWatch`, commit `cdc38b5`) is licensed under **GPL-3.0**. TokDock is licensed under **GPL-3.0-or-later**, which is **compatible** with GPL-3.0.

| TokDock File | Classification | Provenance Details |
|---|---|---|
| [antigravity.ts](./src/lib/providers/antigravity.ts) | **Adapted / Derivative** | Local `language_server` `ps` + `lsof` discovery and `/exa.language_server_pb.LanguageServerService/GetUserStatus` JSON flow adapted from `onWatch` (`antigravity_agent.go`) and `Quota` (Apache-2.0) into TypeScript. |
| [opencode-go.ts](./src/lib/providers/opencode-go.ts) | **Adapted / Derivative** | Endpoint & 5h/weekly/monthly parsing adapted from `onWatch` (`opencode_agent.go`). |
| [grok-bot.ts](./src/lib/providers/grok-bot.ts) & [grok-bot-api.ts](./src/lib/providers/grok-bot-api.ts) | **Adapted / Derivative** | `GetSandUsageStatus` ConnectRPC headers & payload handling adapted from `onWatch` (`grok_agent.go`), `ai-usage-dashboard` (MIT), and `grok-bot-usage` (MIT). |
| [adaptive.ts](./src/lib/daemon/adaptive.ts) | **Inspired / Independent** | Standard exponential backoff / interval clamping written from scratch in TypeScript (concept inspired by `onWatch`, zero Go code copied). |
| [install-launchd.ts](./scripts/install-launchd.ts) | **Independent** | Standard Apple `LaunchAgent` XML plist generator written independently in TypeScript. |
| [dispatcher.ts](./src/lib/notifications/dispatcher.ts) | **Independent** | HMAC-SHA256 webhook signer & `osascript` dispatcher written independently using TokDock's `safeHttpsRequest`. |

**Critical Copyleft Implications:**
- **Not MIT-compatible for relicensing:** Because TokDock includes GPL-3.0-derived code from `onWatch` (and declares `GPL-3.0-or-later`), TokDock **cannot** be relicensed under MIT or a proprietary closed-source license unless all `onWatch` (GPL-3.0) derivative code is cleanly removed/rewritten from scratch.
- **Commercial distribution under GPL-3.0:** Selling or distributing TokDock commercially is legally permitted under GPL-3.0 **only if** the full corresponding source code of the entire work is made available to recipients under GPL-3.0.

---

## 2. Public UI provenance

The public release uses shadcn/ui primitives from `src/components/ui/` and
the MIT-licensed ReUI Badge, Alert, Frame, and Data Grid from the public
`base-nova` registry. The Data Grid uses the Lucide icons selected by the
project configuration. The sidebar, key vault, quota, and cost views compose
these primitives with TokDock's own navigation, data, and controls.

The public registry configuration has no authentication header. Paid blocks
are excluded from the public release. The licenses for the bundled primitives
are in [ReUI-LICENSE](./licenses/ReUI-LICENSE) and
[shadcn-ui-LICENSE](./licenses/shadcn-ui-LICENSE).

---

## 3. Dependency License Audit (`package-lock.json`)

Total packages audited in `package-lock.json`: **727**

| License | Count | Compatibility with GPL-3.0-or-later | Notes |
|---|---|---|---|
| `MIT` | 633 | Compatible | Core Next.js, React, Recharts, Lucide, TanStack, Zod, WebAuthn |
| `Apache-2.0` | 40 | Compatible | Allowed under GPLv3 |
| `ISC` | 36 | Compatible | Permissive |
| `MPL-2.0` | 13 | Compatible | Weak file-level copyleft |
| `BSD-2-Clause` / `BSD-3-Clause` | 21 | Compatible | Permissive |
| `LGPL-3.0-or-later` | 10 (+4 dual) | Compatible | `@img/sharp-libvips-*` (Next.js transitive image dependency); compatible with GPL-3.0 and commercial use when dynamically linked / standard npm install |
| `0BSD` / `CC0-1.0` / `BlueOak-1.0.0` / `Python-2.0` / `CC-BY-4.0` | 9 | Compatible | Permissive / attribution-only |

Zero `AGPL`, `SSPL`, `BSL`, `CC-BY-NC`, or `UNKNOWN` npm dependencies exist in `package-lock.json`.

---

## 4. Unofficial OAuth & Internal Endpoint ToS Risks

| Integration | Mechanism | Risk Level | ToS / Stability Assessment |
|---|---|---|---|
| **Antigravity OAuth** ([antigravity-oauth.ts](./src/lib/auth/antigravity-oauth.ts)) | Uses local Antigravity installation's OAuth client (SHA-256 verified, not hardcoded) + `daily-cloudcode-pa.googleapis.com` | **Medium** | Undocumented internal endpoint; Google may rotate the OAuth client, restrict redirect URIs, or change `retrieveUserQuotaSummary` at any time. |
| **Grok Bot / Cursor PKCE** ([grok-bot-oauth.ts](./src/lib/auth/grok-bot-oauth.ts)) | Uses Cursor's `loginDeepControl` PKCE flow + `api2.cursor.sh` ConnectRPC | **Medium** | Private ConnectRPC endpoints (`GetSandUsageStatus`, `GetCurrentPeriodUsage`); not an official third-party developer API. |
| **The X Subscription** ([x-subscription.ts](./src/lib/providers/x-subscription.ts)) | Reads `~/.grok/auth.json` + calls `cli-chat-proxy.grok.com/v1/billing` | **Medium** | Private billing proxy endpoint; schema may change without notice. |
| **Claude / Codex / Copilot** | Reads local official CLI credentials (`~/.codex`, Keychain `Claude Code-credentials`, `gh`) | **Low–Medium** | Read-only usage endpoints; unofficial for third-party apps. |
| **Official API-Key Providers** (OpenAI Admin, Anthropic Admin, Vertex AI, DeepSeek, Groq, OpenRouter, ElevenLabs, etc.) | Official documented APIs with user-supplied keys / `gcloud` | **Low** | Fully compliant with provider ToS. |

---

## 5. Provider Logos & Trademark Audit

- **File:** [provider-logo.tsx](./src/components/provider-logo.tsx)
- **Severity:** **Medium (for Open-Source / Commercial Distribution)**
- **Finding:** Includes inline SVG brand marks for OpenAI, Anthropic/Claude, Gemini, GitHub Copilot, Cursor, X/Grok, and Antigravity. Brand logos are protected by trademark law (separate from code copyright).
- **Proposed Fix:** Acceptable for personal local use; for public open-source or commercial distribution, replace third-party SVG trademarks with generic monogram badges or obtain formal brand permission.

---

## 6. Attribution Compliance (`NOTICE` & `licenses/`)

Verified present and up to date:
- [NOTICE](./NOTICE) lists all 10 third-party upstream sources (`Quota`, `OpenUsage`, `onWatch`, `opencode-zen-fut-api`, `CodexBar`, `AntigravityAccManager`, `ai-usage-dashboard`, `grok-bot-usage`, `grokbot-usage-cli`, `VertexMonitor`, `agy-auth`, `Win-CodexBar`, `UsageBar`).
- `licenses/` contains the full license texts for all listed third-party projects.

---

## 7. Go / No-Go Verdicts

| Context | Verdict | Rationale |
|---|---|---|
| **1. Personal Local Use** | **GO** | The public UI and core can run locally under the project and dependency licenses. |
| **2. Public Open-Source Release** | **UI license finding addressed** | The public UI uses MIT-licensed primitives. Provider terms and trademark considerations are discussed separately. |
| **3. Future Commercial Distribution** | **Separate review** | Consider GPL-3.0 source obligations and provider terms for unofficial OAuth and internal endpoints. |

---

## Re-Audit `v1.0.0-rc.1` (2026-12-01)
- **Zero AGPL-3.0 code incorporated**: `tokscale` web app was explicitly excluded; only MIT-licensed concepts/schemas (`LiteLLM`, `Models.dev`, `ccusage`, `tokstat`, `OpenUsage`, `CodexBar`) were referenced.
- Third-party attributions documented in `NOTICE` and `PRICING-SOURCES.md`.
