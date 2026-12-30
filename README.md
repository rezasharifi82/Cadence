<div align="center">

# Cadence

**The day is a film.**  
A single-user personal AI life-planner built on a strictly **$0 free-tier stack** — shipped as an installable **PWA** and a signed **Android TWA APK** (`com.maresha.cadence`) from one Cloudflare Worker.

<p>
  <a href="https://github.com/rezasharifi82/Cadence/actions/workflows/deploy.yml">
    <img src="https://github.com/rezasharifi82/Cadence/actions/workflows/deploy.yml/badge.svg" alt="CI & Deploy" />
  </a>
  <a href="https://github.com/rezasharifi82/Cadence/actions/workflows/apk.yml">
    <img src="https://github.com/rezasharifi82/Cadence/actions/workflows/apk.yml/badge.svg" alt="Build Android APK" />
  </a>
  <img src="https://img.shields.io/badge/unslop_craft-100%2F100_A+-E8B14E?style=flat&labelColor=0B0B0D" alt="Unslop Craft 100/100 A+" />
  <img src="https://img.shields.io/badge/vitest-35_passing-E8B14E?style=flat&labelColor=0B0B0D" alt="Vitest 35 Passing" />
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat&labelColor=0B0B0D&logo=typescript&logoColor=white" alt="TypeScript Strict" />
</p>
<p>
  <img src="https://img.shields.io/badge/Cloudflare-Workers_%7C_D1_%7C_KV_%7C_R2-F38020?style=flat&labelColor=0B0B0D&logo=cloudflare&logoColor=white" alt="Cloudflare Free Tier" />
  <img src="https://img.shields.io/badge/React_19-Tailwind_v4-61DAFB?style=flat&labelColor=0B0B0D&logo=react&logoColor=black" alt="React 19 + Tailwind v4" />
  <img src="https://img.shields.io/badge/Gemini-Free_Tier_Proxy-8E75B2?style=flat&labelColor=0B0B0D&logo=googlegemini&logoColor=white" alt="Gemini Free Tier" />
  <img src="https://img.shields.io/badge/Android_TWA-com.maresha.cadence-3DDC84?style=flat&labelColor=0B0B0D&logo=android&logoColor=white" alt="Android TWA" />
  <img src="https://img.shields.io/badge/stack_cost-%240%2Fmo-E8B14E?style=flat&labelColor=0B0B0D" alt="$0 Stack" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-ECE7DA?style=flat&labelColor=0B0B0D" alt="MIT License" />
  </a>
</p>

**[Live App](https://cadence.sharifi-mohammadreza2002.workers.dev)** ·
**[User Guide](docs/USER-GUIDE.md)** ·
**[Implementation Guide](docs/IMPLEMENTATION.md)** ·
**[Operations Runbook](docs/runbook.md)** ·
**[Secrets Inventory](docs/secrets.md)**

</div>

---

## What Cadence Does

| Surface | Capability |
| --- | --- |
| **Today** | Scroll-driven 4-scene cinematic morning brief (`hero`, `timeline`, `first move`, `risks`) scrubbing forward and backward with reduced-motion fallback, plus compact open-task list. |
| **Chat** | Ping-pong Gemini planner (`Q 1/5` → `5/5` max) that clarifies deadlines, scope, effort, and destinations, then proposes editable task / calendar / sheet cards. Confirm executes real writes and logs external links. Also reads uploaded R2 files, pasted URLs, and unread Gmail. |
| **Tasks** | Quick-add with calibrated estimate (`model_lite` + deterministic fallback), live `mm:ss` timer, task detail editor, completion actuals prompt (`15/30/45/60m` + custom), and offline queue with automatic reconnect sync. |
| **Week** | 7-day rolling plan generated Sunday evening with tap-to-reschedule (no drag-and-drop). |
| **Wrapped** | Nightly 6-scene animated recap (completed count, focus minutes, accuracy, streak, and `1080×1350` `<canvas>` PNG share card) with both scroll scrubbing and Play/Pause auto-advance. |
| **Accuracy** | Online EWMA time-estimation loop in log ratio space (`α = 0.35`, cold-start global fallback, widened band when `n < 3`), 14-point SVG trend chart with `1.2×` goal line, and plain-language insights. |
| **Settings (Admin)** | Manage Gemini models & daily RPD budget, timezone/brief/wrap schedule, VAPID Web Push + `ntfy.sh`, multiple Google OAuth accounts, Sheet/List/Calendar Mappings wizard (5-row preview), Gmail IMAP/SMTP App Password, and R2 files — no redeploys needed. |

---

## Architecture

One Cloudflare Worker serves static PWA assets, the Hono API, Digital Asset Links (`/.well-known/assetlinks.json`), and a single `*/15 * * * *` cron trigger.

```mermaid
flowchart LR
  PWA["PWA (Desktop & Mobile)\nReact 19 · Tailwind v4 · SW"] -->|HTTPS + HttpOnly Cookie| W["Cloudflare Worker\nHono (worker/index.ts)"]
  APK["Android TWA APK\ncom.maresha.cadence"] --> PWA
  CRON["Cron Trigger\n*/15 * * * *"] --> W

  W --> D1[("D1 SQLite\ncadence-db")]
  W --> KV[("KV\ncadence-kv")]
  W --> R2[("R2\ncadence-files")]
  W --> GEM["Gemini REST API\n(server-side proxy)"]
  W --> GOOG["Google OAuth (PKCE)\nTasks · Calendar · Sheets · Docs"]
  W --> IMAP["Gmail IMAP :993 / SMTP :465\n(App Password via connect())"]
  W --> PUSH["Web Push (VAPID ES256)\n+ ntfy.sh fallback"]
```

---

## $0 Free-Tier Stack

| Layer | Choice | Highlights |
| --- | --- | --- |
| Frontend | Vite 6 + React 19 + TypeScript + Tailwind CSS v4 | Initial JS `~88 kB` gz; `Today`, `Wrapped`, `Week`, and motion engine lazy-split |
| Backend | Cloudflare Workers Free + Hono | 100k req/day, 10 ms CPU, single deploy with static assets |
| Database / State / Files | D1 (`cadence-db`) · KV (`cadence-kv`) · R2 (`cadence-files`) | 10-table indexed schema; KV strictly for OAuth state + 10-min Gmail cache |
| LLM | Google AI Studio (`gemini-flash-latest` / `gemini-flash-lite-latest`) | Daily `budget_rpd` gate, 2× backoff+jitter on `429/503`, auto-downgrade to lite |
| Google Integrations | PKCE `S256` OAuth (sensitive scopes only) | Published *In production (unverified)* to avoid 7-day refresh-token expiry; **zero `gmail.*` OAuth scopes** |
| Email | `cloudflare:sockets` IMAP (`993`) + SMTP (`465`) + `postal-mime` | App Password encrypted with AES-GCM-256; SMTP includes `copy_draft` fallback |
| Notifications | Pure WebCrypto P-256 `ES256` VAPID Web Push + `ntfy.sh` | Empty-payload tick; SW fetches fresh `/api/today` and deep-links |
| Android APK | Bubblewrap TWA (`com.maresha.cadence`) | Sideloaded signed APK (`899 KB`); live `assetlinks.json` verification |
| Quality & Craft | Vitest · strict `tsc` · `unslop-mcp` | 35/35 unit tests passing; **`100/100 (Grade A+)`** across all 7 UI craft pillars |

---

## Quick Start

### 1. Laptop (Live App or Local Dev)
- **Live URL:** [`https://cadence.sharifi-mohammadreza2002.workers.dev`](https://cadence.sharifi-mohammadreza2002.workers.dev)
- **Read your local `APP_PIN`:**
  ```bash
  grep '^APP_PIN=' .dev.vars
  ```
- **Run local dev server:**
  ```bash
  npm ci
  npm run db:migrate:local
  npm run worker:dev
  ```
- **Run all checks:**
  ```bash
  npm run typecheck && npm run test && npx -y unslop-mcp audit src --fail-under 90 && npm run build
  ```

### 2. Android Phone
- **PWA (instant):** Open the live URL in Chrome → **⋮ → Add to Home screen / Install app**.
- **Signed APK (`com.maresha.cadence`):** Transfer `twa/app-release-signed.apk` to your phone and install (or run `adb install -r twa/app-release-signed.apk`). Opens standalone with no Chrome URL bar.

Full step-by-step laptop, Admin panel, OAuth, Gmail App Password, and Android instructions are in **[`docs/USER-GUIDE.md`](docs/USER-GUIDE.md)**.

---

## Security & Secrets Hygiene

- **Single-user PIN gate** backed by HMAC-SHA256 signed `HttpOnly` cookies (`SESSION_SECRET`).
- **Encryption at rest:** Google OAuth tokens and Gmail App Passwords are AES-GCM-256 encrypted (`TOKEN_ENC_KEY`) in D1; `encrypted_blob` is never returned over HTTP.
- **No client-side AI keys:** `GEMINI_API_KEY` lives exclusively in Cloudflare Worker secrets (`.dev.vars` locally with `chmod 600`).
- **No restricted Gmail OAuth:** Gmail uses an App Password over TLS TCP (`connect()`) instead of `gmail.readonly`.
- **No committed secrets or signing keys:** `.dev.vars`, `twa/android.keystore`, `twa/*.apk`, and `twa/local.properties` are strictly gitignored.

See **[`docs/secrets.md`](docs/secrets.md)** for the full inventory, backup checklist, and rotation commands.

---

## CI/CD Workflows

| Workflow | Trigger | Purpose |
| --- | --- | --- |
| [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) | Push/PR to `main`, manual | Typecheck, Vitest, `unslop-mcp` audit (`>= 90`), Vite build, Cloudflare deploy (`main` only), live `/api/health` check |
| [`.github/workflows/apk.yml`](.github/workflows/apk.yml) | Tag `v*`, manual | Build, zipalign, and sign `com.maresha.cadence` APK with JDK 17 + API 36 + `-Xmx2g`; attach APK to GitHub Release on tags |
| [`.github/workflows/docs-pages.yml`](.github/workflows/docs-pages.yml) | Manual (`workflow_dispatch`) | Publish styled static documentation portal to GitHub Pages |

---

## Documentation

| Document | Contents |
| --- | --- |
| [`docs/IMPLEMENTATION.md`](docs/IMPLEMENTATION.md) | Architecture, $0 stack limits, P0–P10 build walkthrough & pitfalls fixed, D1 schema, full `/api/*` table, EWMA math |
| [`docs/USER-GUIDE.md`](docs/USER-GUIDE.md) | Step-by-step laptop, Settings/Admin panel, Chrome PWA, and Android APK sideloading guide |
| [`docs/secrets.md`](docs/secrets.md) | Every local, Worker, GitHub Actions, and D1-encrypted secret with rotation steps |
| [`docs/runbook.md`](docs/runbook.md) | OAuth reconnect, Gmail App Password rotation, keystore restore, free-tier exhaustion playbook, 7-day burn-in |
| [`docs/design-notes.md`](docs/design-notes.md) | Craft rules distilled from `cinematic-scroll`, `AntiSlopUI`, and `unslop` |
| [`scripts/smoke.md`](scripts/smoke.md) | End-to-end manual verification checklist (desktop PWA + Android APK) |
| [`TODO.md`](TODO.md) · [`PROGRESS.md`](PROGRESS.md) | Journey Path (`P0`–`P10`) completion status and chronological build log |
| [`SPEC.md`](SPEC.md) · [`AGENTS.md`](AGENTS.md) | Full original specification and repository conventions |

---

## License

Released under the [MIT License](LICENSE).
