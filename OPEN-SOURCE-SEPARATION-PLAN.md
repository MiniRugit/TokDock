# TokDock — Open-Source Separation & License Architecture Plan

**Status:** The public UI uses free components. The personal build is maintained separately.

**Current Project License:** `GPL-3.0-or-later` (`package.json`)

## 1. Release layers

| Layer | Contents |
|---|---|
| TokDock Core | Provider monitoring, routing, cost analysis, local storage, API, CLI, and tests |
| Public UI | MIT-licensed shadcn/ui and ReUI Free primitives, TanStack Table, and Recharts |
| Personal UI overlay | Paid blocks belong in the separate private workspace |

The public UI keeps the collapsible sidebar, quota tables, cost views, theme
switching, and Privacy Mode. See [the license audit](./LICENSE-AUDIT.md) and
[NOTICE](./NOTICE) for the UI sources and license copies.

## 2. `onWatch` (`GPL-3.0`) Provenance & Licensing Options

| File | Provenance | Impact |
|---|---|---|
| `src/lib/providers/antigravity.ts` | Adapted from `onWatch` (`antigravity_agent.go`) + `Quota` (Apache-2.0) | Copyleft `GPL-3.0` |
| `src/lib/providers/opencode-go.ts` | Adapted from `onWatch` (`opencode_agent.go`) | Copyleft `GPL-3.0` |
| `src/lib/providers/grok-bot.ts`, `grok-bot-api.ts` | Adapted from `onWatch` (`grok_agent.go`) + `grok-bot-usage` (MIT) | Copyleft `GPL-3.0` |

**Options (requiring explicit user decision before any license change):**
- **Option A (Recommended for Open Source): Keep `GPL-3.0-or-later`**, use MIT `shadcn/ui`, ReUI Free, and TanStack Table for the public UI.
- **Option B (Only if future commercial closed-source distribution is required):** Clean-room re-implementation from public provider docs of the 4 `onWatch`-derived files (superficial rewriting does **not** remove GPL-3.0 obligations; requires a documented clean-room spec without consulting `onWatch` source) + obtaining explicit permission from all contributors.

---

## 3. OAuth ToS, Trademarks & Dependencies

- **Unofficial OAuth / Private Endpoints:** Antigravity, Cursor/Grok Bot, X Subscription, Claude, Codex, and Copilot rely on local CLI/app credentials or private endpoints. For public open-source distribution, document clearly in `README.md` and `SECURITY.md` that these are local-only, user-authorized integrations and may break if providers change private APIs.
- **Trademarks & Logos (`src/components/provider-logo.tsx`):** Replace third-party brand SVGs (OpenAI, Claude, Copilot, Cursor, X/Grok, Antigravity) in the Public UI with clean geometric/monogram badges (`TS` style) so no trademark rights are infringed.
- **Dependencies (`package-lock.json`):** All 727 npm dependencies are GPL-3.0-compatible (`MIT`, `Apache-2.0`, `ISC`, `MPL-2.0`, `BSD`, `LGPL-3.0-or-later` via `@img/sharp-libvips-*`). No `AGPL`/`SSPL`/`CC-BY-NC` packages exist.
