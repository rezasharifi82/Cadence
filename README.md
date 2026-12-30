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
  <img src="https://img.shields.io/badge/vitest-42_passing-E8B14E?style=flat&labelColor=0B0B0D" alt="Vitest 42 Passing" />
  <img src="https://img.shields.io/badge/auth-PBKDF2_%2B_429_Rate_Limit-22C55E?style=flat&labelColor=0B0B0D" alt="PBKDF2 + 429 Rate Limit" />
</p>
<p>
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat&labelColor=0B0B0D&logo=typescript&logoColor=white" alt="TypeScript Strict" />
  <img src="https://img.shields.io/badge/Cloudflare-Workers_%7C_D1_%7C_KV_%7C_R2-F38020?style=flat&labelColor=0B0B0D&logo=cloudflare&logoColor=white" alt="Cloudflare Free Tier" />
  <img src="https://img.shields.io/badge/React_19-Tailwind_v4-61DAFB?style=flat&labelColor=0B0B0D&logo=react&logoColor=black" alt="React 19 + Tailwind v4" />
  <img src="https://img.shields.io/badge/Gemini-Free_Tier_Proxy-8E75B2?style=flat&labelColor=0B0B0D&logo=googlegemini&logoColor=white" alt="Gemini Free Tier" />
  <img src="https://img.shields.io/badge/Android_TWA-com.maresha.cadence-3DDC84?style=flat&labelColor=0B0B0D&logo=android&logoColor=white" alt="Android TWA" />
  <img src="https://img.shields.io/badge/stack_cost-%240%2Fmo-E8B14E?style=flat&labelColor=0B0B0D" alt="$0 Stack" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-ECE7DA?style=flat&labelColor=0B0B0D" alt="MIT License" />
  </a>
</p>

<br />

<img src="docs/media/cadence-walkthrough.gif" alt="Cadence animated walkthrough across Login, Today, Chat, Tasks, Week, Wrapped, Accuracy, and Settings" width="820" />

<br /><br />

**[User Guide](docs/USER-GUIDE.md)** ·
**[Implementation Guide](docs/IMPLEMENTATION.md)** ·
**[Operations Runbook](docs/runbook.md)** ·
**[Secrets Inventory](docs/secrets.md)** ·
**[Releases](https://github.com/rezasharifi82/Cadence/releases)**

</div>

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/01-login.png" alt="PBKDF2 Username and Password Sign In" />
      <br /><sub><b>Sign In</b> — PBKDF2-SHA256 + 429 brute-force lockout</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/02-today.png" alt="Today cinematic scroll brief and live calendar" />
      <br /><sub><b>Today</b> — Scroll-driven morning brief &amp; live 24h calendar</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/03-chat.png" alt="Ping-pong Gemini chat planner" />
      <br /><sub><b>Chat</b> — Ping-pong Gemini planner with live calendar context</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/04-tasks.png" alt="Tasks with calibrated estimates and Google sync" />
      <br /><sub><b>Tasks</b> — Quick-add calibration, timer &amp; Google Tasks sync</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/05-week.png" alt="Live 7-day Google Calendar and task week view" />
      <br /><sub><b>Week</b> — Live 7-day calendar, add/remove events &amp; reschedule</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/06-wrapped.png" alt="Nightly Wrapped animated recap" />
      <br /><sub><b>Wrapped</b> — 6-scene nightly recap + PNG share card</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/07-accuracy.png" alt="EWMA calibration accuracy chart" />
      <br /><sub><b>Accuracy</b> — Online EWMA estimator &amp; 14-point trend chart</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/08-settings.png" alt="Settings admin panel" />
      <br /><sub><b>Settings</b> — Connections, mappings, Gmail, R2, Gemini &amp; push</sub>
    </td>
  </tr>
</table>

---

## What Cadence Does

| Surface | Capability |
| --- | --- |
| **Today** | Scroll-driven 4-scene cinematic morning brief (`hero`, `timeline`, `first move`, `risks`) scrubbing forward and backward with reduced-motion fallback, plus live **Today's Calendar** (next 24h), **Sync Google**, and compact task list. |
| **Chat** | Ping-pong Gemini planner (`Q 1/5` → `5/5` max) with live 7-day Google Calendar awareness. Clarifies deadlines, scope, effort, and destinations, then proposes editable task / calendar / sheet cards. Also reads uploaded R2 files, pasted URLs, and unread Gmail. |
| **Tasks** | Quick-add with calibrated estimate (`model_lite` + deterministic fallback), **Sync Google Tasks**, live `mm:ss` timer, task detail editor, completion actuals prompt (`15/30/45/60m` + custom), and offline queue with auto-sync. |
| **Week** | Live 7-day Google Calendar & task schedule with **+ Add event**, **Remove**, **Sync Google**, and tap-to-reschedule backlog tasks. |
| **Wrapped** | Nightly 6-scene animated recap (completed count, focus minutes, accuracy, streak, and `1080×1350` `<canvas>` PNG share card) with scroll scrubbing and Play/Pause auto-advance. |
| **Accuracy** | Online EWMA time-estimation loop in log ratio space (`α = 0.35`, cold-start global fallback, widened band when `n < 3`), 14-point SVG trend chart with `1.2×` goal line, and plain-language insights. |
| **Settings (Admin)** | Manage Gemini models & daily RPD budget, timezone/brief/wrap schedule, VAPID Web Push + `ntfy.sh`, multiple Google OAuth accounts (auto-map + copyable redirect URI), Sheet/List/Calendar Mappings wizard (recent `drive.file` sheets + 5-row preview + task import), Gmail IMAP/SMTP App Password, and R2 files. |

---

## Architecture

One Cloudflare Worker serves static PWA assets, the Hono API, Digital Asset Links (`/.well-known/assetlinks.json`), public `/privacy`, and a single `*/15 * * * *` cron trigger.

```mermaid
flowchart LR
  PWA["PWA (Desktop & Mobile)\nReact 19 · Tailwind v4 · SW"] -->|HTTPS + 7d HttpOnly Cookie| W["Cloudflare Worker\nHono (worker/index.ts)"]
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
| Frontend | Vite 6 + React 19 + TypeScript + Tailwind CSS v4 | Initial JS `~89 kB` gz; `Today`, `Wrapped`, `Week`, and motion engine lazy-split |
| Backend | Cloudflare Workers Free + Hono | 100k req/day, 10 ms CPU, single deploy with static assets |
| Database / State / Files | D1 (`cadence-db`) · KV (`cadence-kv`) · R2 (`cadence-files`) | 10-table indexed schema; KV strictly for OAuth state, rate limit, and short caches |
| LLM | Google AI Studio (`gemini-flash-latest` / `gemini-flash-lite-latest`) | Daily `budget_rpd` gate, 2× backoff+jitter on `429/503`, auto-downgrade to lite |
| Google Integrations | PKCE `S256` OAuth (non-restricted scopes only) | **Zero `gmail.*` or `drive.metadata.readonly` scopes**; auto-maps primary calendar & task list |
| Email | `cloudflare:sockets` IMAP (`993`) + SMTP (`465`) + `postal-mime` | App Password encrypted with AES-GCM-256; SMTP includes `copy_draft` fallback |
| Notifications | Pure WebCrypto P-256 `ES256` VAPID Web Push + `ntfy.sh` | Empty-payload tick; SW fetches fresh `/api/today` and deep-links |
| Android APK | Bubblewrap TWA (`com.maresha.cadence`) | Sideloaded signed APK (`899 KB`); live `assetlinks.json` verification |
| Quality & Craft | Vitest · strict `tsc` · `unslop-mcp` | **42/42** tests passing; **`100/100 (Grade A+)`** across all 7 UI craft pillars |

---

## Security & Privacy

- **Hardened Auth:** Username + strong random password hashed with **PBKDF2-SHA256** (`100,000` iterations, 16-byte random salt, constant-time compare).
- **Brute-force protection:** KV-backed rate limit blocks an IP for 15 minutes (`429`) after 5 failed login attempts.
- **Sessions:** HMAC-SHA256 signed `HttpOnly; SameSite=Lax; Secure` cookies expiring after **7 days**.
- **Encryption at rest:** Google OAuth tokens and Gmail App Passwords are AES-GCM-256 encrypted (`TOKEN_ENC_KEY`) in D1; `encrypted_blob` is never returned over HTTP.
- **No exposed secrets or emails:** `.dev.vars`, `*.keystore`, `*.apk`, `*.idsig`, `*.swp`, and `local.properties` are gitignored. Public `/privacy` and `/api/me` never expose personal email addresses.

---

## Quick Start (Local Development)

```bash
npm ci
npm run db:migrate:local
npm run worker:dev
```

Run the full verification suite anytime:

```bash
npm run typecheck
npm run test                                  # 42 unit + API integration tests
npx -y unslop-mcp audit src --fail-under 90   # 100/100 (Grade A+)
npm run build
CADENCE_URL=http://127.0.0.1:8787 npm run test:live      # 10-step HTTP E2E
CADENCE_URL=http://127.0.0.1:8787 npm run test:browser   # Headless Chrome E2E
```

*(Note: the public Cloudflare Worker deployment is currently paused/offline by choice. See [`docs/USER-GUIDE.md`](docs/USER-GUIDE.md) and [`docs/secrets.md`](docs/secrets.md) when you're ready to deploy.)*

---

## CI/CD Workflows

| Workflow | Trigger | Purpose |
| --- | --- | --- |
| [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) | Push/PR to `main`, manual | Typecheck, Vitest, `unslop-mcp` audit (`>= 90`), Vite build, Cloudflare deploy (`main` only when CF secrets exist) |
| [`.github/workflows/apk.yml`](.github/workflows/apk.yml) | Tag `v*`, manual | Builds & signs `com.maresha.cadence` APK (skips gracefully when keystore secrets aren't set); attaches APK to GitHub Releases on tags |
| [`.github/workflows/docs-pages.yml`](.github/workflows/docs-pages.yml) | Manual (`workflow_dispatch`) | Publish styled static documentation portal to GitHub Pages |

---

## Documentation

| Document | Contents |
| --- | --- |
| [`docs/USER-GUIDE.md`](docs/USER-GUIDE.md) | Step-by-step laptop, Settings/Admin panel, Chrome PWA, and Android APK guide |
| [`docs/IMPLEMENTATION.md`](docs/IMPLEMENTATION.md) | Architecture, `P0`–`P10` walkthrough, D1 schema, full `/api/*` table, EWMA math |
| [`docs/secrets.md`](docs/secrets.md) | Every local, Worker, GitHub Actions, and D1-encrypted secret with rotation steps |
| [`docs/runbook.md`](docs/runbook.md) | OAuth reconnect, Gmail App Password rotation, keystore restore, exhaustion playbook |
| [`docs/design-notes.md`](docs/design-notes.md) | Craft rules distilled from `cinematic-scroll`, `AntiSlopUI`, and `unslop` |
| [`scripts/smoke.md`](scripts/smoke.md) | End-to-end manual verification checklist |
| [`TODO.md`](TODO.md) · [`PROGRESS.md`](PROGRESS.md) | Journey Path (`P0`–`P10`) tracker and chronological build log |

---

## License

Released under the [MIT License](LICENSE).
