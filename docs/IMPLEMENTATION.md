# Cadence — Complete Implementation Guide

This document is a step-by-step engineering reference for **Cadence**, a single-user personal AI life-planner shipped as both an installable PWA and a signed Android Trusted Web Activity APK (`com.maresha.cadence`) on a strictly **$0 free-tier stack**.

- **Live deployment:** `https://cadence.sharifi-mohammadreza2002.workers.dev`
- **Repository:** `https://github.com/rezasharifi82/Cadence`
- **Source spec:** [`SPEC.md`](../SPEC.md) · **Build log:** [`PROGRESS.md`](../PROGRESS.md) · **Craft contract:** [`design-notes.md`](design-notes.md)

---

## 1. Architecture Overview

One Cloudflare Worker serves everything on a single HTTPS domain: the Vite-built React PWA static assets, the Hono REST/SSE API, the `/.well-known/assetlinks.json` Digital Asset Links file, and the single `*/15 * * * *` cron trigger.

```mermaid
flowchart LR
  subgraph Client["Client Surfaces (Single Codebase)"]
    PWA["Desktop & Mobile PWA\nReact 19 + Tailwind v4 + SW"]
    APK["Android TWA APK\ncom.maresha.cadence (Bubblewrap)"]
  end

  subgraph CF["Cloudflare Workers Free Tier"]
    W["Hono Worker\nworker/index.ts"]
    Assets["Static Assets\n./dist (SPA fallback)"]
    D1[("D1 SQLite\ncadence-db\n10 tables")]
    KV[("KV Namespace\ncadence-kv\ntokens/state/cache")]
    R2[("R2 Bucket\ncadence-files\n10 GB free")]
    Cron["Cron Trigger\n*/15 * * * *"]
  end

  subgraph Ext["External Free APIs"]
    Gem["Gemini REST API\ngemini-flash-latest\ngemini-flash-lite-latest"]
    Google["Google OAuth (PKCE)\nTasks · Calendar · Sheets · Docs"]
    Gmail["Gmail IMAP :993 / SMTP :465\nApp Password via cloudflare:sockets"]
    Push["Web Push (VAPID ES256)\n+ ntfy.sh fallback"]
    Web["Arbitrary Websites\nSSRF-guarded webfetch"]
  end

  PWA -->|HTTPS + HttpOnly cookie| W
  APK -->|TWA standalone shell| PWA
  Cron --> W
  W --> Assets
  W --> D1
  W --> KV
  W --> R2
  W -->|x-goog-api-key server-side| Gem
  W -->|AES-GCM encrypted tokens| Google
  W -->|TLS TCP connect()| Gmail
  W -->|Empty-payload tick| Push
  W -->|10s timeout, 20 KB cap| Web
```

### Key architectural invariants
1. **Single deploy, single origin.** No separate Pages site, no CORS headaches, cookie auth stays `HttpOnly; SameSite=Lax`.
2. **Gemini key never leaves the server.** All model traffic is proxied through `worker/gemini/client.ts` with Pacific-day budget enforcement (`budget_rpd`, default `60`).
3. **D1 is the source of truth; KV is minimal.** KV Free allows ~1,000 writes/day, so KV holds only short-lived OAuth PKCE `state` (`600s` TTL) and `10m` Gmail unread caches. All tasks, briefs, chat history, and telemetry live in D1.
4. **No Gmail OAuth scopes.** `gmail.readonly` is a restricted scope requiring paid third-party verification. Cadence uses Gmail **IMAP (`993`) + App Password** via `cloudflare:sockets` and `postal-mime`, plus confirm-only **SMTP (`465`)** with copy-draft fallback.
5. **Encrypted at rest.** Both Google OAuth tokens and Gmail App Passwords are stored in `connections.encrypted_blob` encrypted with WebCrypto **AES-GCM-256** (`TOKEN_ENC_KEY`).

---

## 2. $0 Free-Tier Stack & Verified Limits

| Layer | Service | Key Free-Tier Limits | How Cadence Stays Within Limits |
| --- | --- | --- | --- |
| Compute + Static | Cloudflare Workers Free | 100k req/day, 10 ms CPU, 128 MB RAM, 50 subrequests, 5 crons | Single `*/15` cron; SPA static assets served from edge; network wait does not count against CPU |
| Database | Cloudflare D1 (`cadence-db`, WEUR) | 5M row reads/day, 100k row writes/day (resets 00:00 UTC), 500 MB/db | Indexed lookups (`idx_tasks_status_due`, `idx_chat_thread`); tiny single-user dataset |
| Cache / State | Cloudflare KV (`cadence-kv`) | ~100k reads/day, ~1k writes/day | Writes only OAuth `state` and 10-min Gmail cache |
| File Storage | Cloudflare R2 (`cadence-files`) | 10 GB storage, free egress | Uploaded files capped at 10 MB; extracted text stored separately in `files_text/{id}.txt` |
| LLM | Google AI Studio (Gemini API) | Free Flash / Flash-Lite (exact RPD shown on logged-in rate-limit page) | `budget_rpd` guard, 2x backoff+jitter on `429/503`, auto-downgrade to `model_lite`, deterministic fallbacks |
| Productivity | Google APIs (sensitive scopes only) | Free Tasks, Calendar, Sheets, Docs | App published *In production (unverified)* to eliminate 7-day token expiry |
| Email | Gmail IMAP/SMTP + App Password | Free | Read-only `EXAMINE INBOX`, max 30 messages, 12 KB/msg cap, `postal-mime` |
| Push | Web Push (VAPID) + `ntfy.sh` | Free | Empty-payload tick; SW fetches `/api/today` fresh (avoids payload encryption bugs) |
| Android APK | Bubblewrap TWA + JDK 17 | Free (sideloaded; skips $25 Play Store fee) | Built in user space with `GRADLE_OPTS="-Xmx2g"`, zero emulator |
| CI/CD | GitHub Actions Free | Free public repo minutes | `deploy.yml`, tag-based `apk.yml`, manual `docs-pages.yml` |

> **Verified delta from Dec 1, 2026:** `gemini-2.5-flash` was retired and reroutes to `gemini-3.5-flash-lite`. Cadence defaults to the live aliases `gemini-flash-latest` (primary) and `gemini-flash-lite-latest` (lite), both configurable in **Settings**.

---

## 3. Phase-by-Phase Build Walkthrough (P0–P10)

Every phase followed `SPEC.md` §14 in strict order, ending with typecheck, tests, build, and a git commit.

### P0 — Boot (`83d15fa`)
- Initialized repo with `SPEC.md`, `AGENTS.md`, `TODO.md`, `PROGRESS.md`, and strict `.gitignore` (blocking `.dev.vars`, `.env*`, `*.keystore`, `*.apk`, `*.aab`).
- Verified Node `v22.22.1` and installed `wrangler 4.177.0`.

### P1 — Design & Research Sources (`d46b354`)
- Read `Motionsites-AI/cinematic-scroll` (`SKILL.md`, `craft.md`, `renaissance-film.md`, `energy-fibres.md`).
- Installed `Vanszs/AntiSlopUI` globally (`~/.agents/skills/antislop-design`) and read its hard gates, typography, and animation references.
- Audited `unslop-mcp` v2.1.2 (72 `SLOP-*` rules across 7 pillars).
- Re-verified Gemini and Cloudflare free-tier limits and distilled everything into [`docs/design-notes.md`](design-notes.md).

### P2 — Cloudflare Skeleton (`a560832`)
- Provisioned D1 `cadence-db` (`8c55cd1b-8969-47a1-928a-447a87cdd5b8`), KV `cadence-kv` (`113b507b03364991b8c14f42cc0043a6`), and R2 `cadence-files`.
- Configured [`wrangler.jsonc`](../wrangler.jsonc) with `nodejs_compat`, `run_worker_first: ["/api/*", "/.well-known/*"]`, and `crons: ["*/15 * * * *"]`.
- Applied [`migrations/0001_init.sql`](../migrations/0001_init.sql) locally and remotely (10 tables, 2 indexes).
- Implemented `worker/lib/crypto.ts` (WebCrypto AES-GCM-256) and `worker/lib/session.ts` (HMAC-SHA256 signed `HttpOnly` cookie `cadence_session`).
- Split strict TypeScript configs (`tsconfig.json` for DOM/React, `tsconfig.worker.json` for `@cloudflare/workers-types`).

### P3 — Gemini Proxy + Ping-Pong Chat Core (`25e8cb6`)
- Built `worker/gemini/client.ts`:
  - Server-side `generateContent` REST call with `x-goog-api-key` and `AbortSignal.timeout(25_000)`.
  - Pacific-day `budget_rpd` gate querying `agent_runs`.
  - On `429`/`503`: up to 2 exponential-backoff-with-jitter retries on `model_primary`, then automatic downgrade to `model_lite`, returning `RATE_LIMITED` if both exhaust.
  - Logs every call (`purpose`, `model`, `input_tokens`, `output_tokens`, `ok`, `latency_ms`) to `agent_runs`.
- Built `worker/gemini/intake.ts` with the verbatim Cadence system prompt, structured JSON `responseSchema`, `countQuestionsAsked`, and hard **5-question cap** coercion (never asks a 6th question; produces an editable proposal with explicit assumptions).
- Added SSE streaming `POST /api/chat` (`worker/routes/chat.ts`), `ChatScreen.tsx` (tappable hint-chips, editable proposal cards, `Q n/5` counter, daily budget badge), and `SettingsScreen.tsx` (with live model `Test` buttons).

### P4 — Task Engine + EWMA Estimator (`feeac10`)
- Implemented `worker/lib/estimator.ts` (`SPEC.md` §8 exact math — see Section 6 below).
- Added `worker/routes/tasks.ts` (CRUD, quick-add parse via `model_lite` with deterministic fallback, idempotent timer start/stop, EWMA update on completion) and `worker/routes/accuracy.ts`.
- Built `TasksScreen.tsx` (quick-add confirm card, Today/Next/Done groups, live `mm:ss` timer, detail `<dialog>`, completion actuals `<dialog>` with `15/30/45/60m` chips) and `AccuracyScreen.tsx` (KPI cards, inline SVG 14-point trend chart with `1.2×` goal line, per-scope table).
- Injected live `estimation_stats` summary directly into the chat intake system prompt.
- **Verified live adaptation:** completing 5 tasks with `raw=30m, actual=45m` moved estimates `30m → 35m → 38m → 40m → 42m → #6: 43m` (`factor=1.431`).

### P5 — Google Connections & Mappings Wizard (`72a17db`)
- Built `worker/google/oauth.ts` using **PKCE `S256`**, KV `state` (`600s` TTL), AES-GCM encrypted tokens, automatic token refresh, refresh-token preservation on reconnect, and `needs_reauth` detection on `invalid_grant`.
- **Sensitive-only scopes (zero `gmail.*`):** `openid`, `email`, `profile`, `tasks`, `calendar.events`, `spreadsheets`, `documents.readonly`, `drive.file`.
- Built `worker/google/apis.ts` (Tasks, Calendar, Sheets, Docs) and `worker/google/executor.ts` (transactional-ish writes behind Confirm storing `external_refs`, isolating per-item errors so one expired target never blocks the rest).
- Added global red **Reconnect required** banner in `App.tsx`, plus Connections & Mappings wizard (5-row Sheet preview + column letter mapping) in `SettingsScreen.tsx`.

### P6 — Gmail IMAP/SMTP + R2 Files + Webfetch (`b0de5d8`)
- Added `postal-mime` and built `worker/imap/client.ts` over `cloudflare:sockets` (`EXAMINE INBOX`, `SEARCH UNSEEN SINCE <14d>`, capped `BODY.PEEK[]<0.12288>`, max 30 messages, 1 retry + header-only fallback).
- Built `worker/imap/smtp.ts` (confirm-only port `465` TLS returning `{ sent: false, fallback: 'copy_draft', draft, error }` when SMTP fails).
- Built `worker/lib/webfetch.ts` with SSRF protection (`isSafePublicUrl` blocking localhost/private IPs/non-http schemes), HTML stripping, `10s` timeout, and `20 KB` cap.
- Built `worker/routes/files.ts` storing originals under `files/{id}` and extracted text under `files_text/{id}.txt`.
- **Pitfall fixed:** Cloudflare R2 `list()` omits `customMetadata` unless `include: ['customMetadata', 'httpMetadata']` is explicitly passed (requiring a type assertion against `@cloudflare/workers-types` 4.20260401).
- Wired URL fetching, Gmail unread summaries, and R2 file excerpts into `POST /api/chat` with a direct-answer rule so factual questions return `kind: "ack"` immediately.

### P7 — Cron Intelligence, Cinematic Today, Wrapped & Week (`335e984`)
- Built `worker/cron/scheduler.ts` (`getLocalTimeParts`, `isInWindow`, `evaluateCronTriggers`, `runScheduledCron`) with strict `(date, type)` dedupe against D1.
- Built `worker/cron/briefs.ts` with budget guards and deterministic fallbacks:
  - Morning brief: 4 scenes (`hero`, `timeline`, `task` First move, `risk`).
  - Evening wrap: 6 scenes (`hero`, completed, focus minutes by category, accuracy, streak, share card).
  - Weekly plan: 7 `week_day` scenes.
- Built `src/motion/useScrollScrub.ts` implementing exponential scroll-playhead following (`s += (goal - s) * (1 - exp(-dt/120))`) forward and backward, with instant static fallback under `prefers-reduced-motion`.
- Lazy-loaded `TodayScreen.tsx` (`2.71 kB` gz), `WrappedScreen.tsx` (`2.93 kB` gz, includes 1080×1350 `<canvas>` PNG download + Play/Pause auto-advance), and `WeekScreen.tsx` (`1.45 kB` gz, drag-free tap-to-reschedule).

### P8 — Web Push, Offline PWA & Anti-Slop 100/100 (`f9f341c`)
- Generated `192×192`, `512×512`, and maskable PNG icons (`public/icons/`) matching `#0B0B0D` + `#E8B14E`.
- Built `worker/push/vapid.ts` with pure WebCrypto **ECDSA P-256 (`ES256`)** JWT signing, empty-payload Web Push ticks (`TTL: 86400`), automatic `404`/`410` stale subscription pruning, and optional `ntfy.sh` fallback.
- Built `public/sw.js` (app-shell precache, cache-first `/assets/*` & `/icons/*`, network-first `/api/today` & `/api/briefs*`, push fetch + rich notification, click deep-link to `/?screen=today`).
- Built `src/lib/offlineQueue.ts` queueing task completion toggles in `localStorage` and flushing automatically on `online`.
- **Anti-slop remediation (`unslop-mcp`):** initial audit scored `69/100 (Grade D)`. Adding strict tracking tokens, `motion-reduce:transition-none`, `max-w-4xl` bounds, explicit `focus-visible`/`active`/`hover`/`disabled` states, and `aria-label` attributes raised the score to **`100/100 (Grade A+)`** with **0 violations across all 7 pillars**.
- Deployed live to `https://cadence.sharifi-mohammadreza2002.workers.dev` and uploaded all Worker secrets.

### P9 — Signed Android TWA APK (`dcd2ff9`, `ad11988`)
- Built `worker/lib/assetlinks.ts` serving `/.well-known/assetlinks.json` for `com.maresha.cadence`.
- Because non-interactive `sudo` was unavailable, installed `@bubblewrap/cli`, Temurin OpenJDK `17.0.21.1`, and Android SDK (`platforms;android-36`, `build-tools;36.0.0`, `platforms;android-34`, `build-tools;34.0.0`) strictly in user space (`~/.bubblewrap/`).
- Generated `twa/android.keystore` (RSA 2048, alias `android`, passwords stored silently in `.dev.vars`).
- **Pitfall fixed:** Bubblewrap CLI checks for the legacy `tools/bin/sdkmanager` path and `app/build.gradle` targets `compileSdkVersion 36`. Built directly with `./gradlew assembleRelease --no-daemon -Dorg.gradle.jvmargs="-Xmx2g"` (`BUILD SUCCESSFUL in 2m 42s`), then ran `zipalign` + `apksigner` to produce `twa/app-release-signed.apk` (`899 KB`, verified).
- Uploaded public signing fingerprint as `ASSETLINKS_SHA256`:
  ```
  8A:55:67:7F:80:DC:22:63:5D:88:53:2C:1F:B0:88:73:E0:27:9D:BB:10:1C:37:A4:31:D4:F3:D8:13:CB:6D:09
  ```

### P10 — CI/CD, Hardening & Handover (`ad11988`+)
- Added/refined `.github/workflows/deploy.yml`, `.github/workflows/apk.yml`, and `.github/workflows/docs-pages.yml`.
- Completed [`docs/secrets.md`](secrets.md), [`docs/runbook.md`](runbook.md), [`scripts/smoke.md`](../scripts/smoke.md), this guide, [`docs/USER-GUIDE.md`](USER-GUIDE.md), and [`README.md`](../README.md).

---

## 4. Database Schema Reference (D1 SQLite)

Defined in [`migrations/0001_init.sql`](../migrations/0001_init.sql) — 10 tables, 2 indexes:

| Table | Purpose | Key Columns / Constraints |
| --- | --- | --- |
| `settings` | Single-user runtime config | `key` (PK), `value`, `updated_at` (`model_primary`, `model_lite`, `tz`, `brief_time`, `wrap_time`, `weekly_day`, `budget_rpd`, `ntfy_topic`) |
| `connections` | External accounts registry | `id` (PK), `kind` (`google_oauth`\|`gmail_imap`\|`ntfy`), `status` (`active`\|`needs_reauth`\|`error`), `encrypted_blob` (AES-GCM), `scopes`, `account_email` |
| `mappings` | User-managed destination mapping | `id` (PK), `connection_id` (FK), `kind` (`sheet`\|`tasklist`\|`calendar`\|`docs`), `external_id`, `purpose`, `column_map` (JSON), `is_default` |
| `tasks` | Local task ledger | `id` (PK), `category`, `complexity` (1–5), `status`, `priority` (1–5), `est_raw_min`, `est_cal_min`, `due_at`, `scheduled_at`, `external_refs` (JSON). Index: `idx_tasks_status_due(status, due_at)` |
| `time_entries` | Timer sessions / actuals | `id` (PK), `task_id` (FK), `started_at`, `ended_at` (`NULL` while running), `minutes` |
| `estimation_stats` | EWMA calibration state | `scope` (PK), `n`, `mu_log_ratio`, `var_log_ratio`, `updated_at` |
| `briefs` | Morning, evening, and weekly payloads | `id` (PK), `date`, `type` (`morning`\|`evening`\|`weekly`), `content` (JSON), `pushed_at`, `read_at`. `UNIQUE(date, type)` |
| `chat_messages` | Thread history | `id` (PK), `thread_id`, `role`, `content` (JSON for structured cards). Index: `idx_chat_thread(thread_id, created_at)` |
| `agent_runs` | Gemini observability & RPD ledger | `id` (PK), `purpose`, `model`, `input_tokens`, `output_tokens`, `ok`, `latency_ms`, `created_at` |
| `push_subs` | Web Push subscriptions | `id` (PK), `endpoint` (UNIQUE), `p256dh`, `auth`, `created_at` |

---

## 5. API Endpoint Reference

All `/api/*` endpoints return `{ ok: true, data }` or `{ ok: false, error }`. Every endpoint except `/api/health`, `/api/auth/login`, `/api/auth/logout`, `/api/connections/oauth/callback`, and `/.well-known/assetlinks.json` requires a valid signed `cadence_session` cookie.

| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | D1 liveness probe (`SELECT 1`) |
| `GET /.well-known/assetlinks.json` | Public | Android TWA Digital Asset Links (`com.maresha.cadence`) |
| `POST /api/auth/login` | Public | Verifies `APP_PIN` → sets signed `HttpOnly` session cookie |
| `POST /api/auth/logout` | Public | Clears session cookie |
| `GET /api/me` | Required | Session verification |
| `GET /api/settings` · `PUT /api/settings` | Required | Read/update models, budget, timezone, brief/wrap times, `ntfy_topic` |
| `POST /api/settings/test-model` | Required | One-shot Gemini connectivity check for a configured model ID |
| `GET /api/connections` · `POST /api/connections` | Required | List / add Google OAuth, Gmail IMAP, or ntfy connections (`encrypted_blob` never returned) |
| `PATCH /api/connections/:id` · `DELETE /api/connections/:id` | Required | Edit or remove connection |
| `GET /api/connections/:id/oauth/start` | Required | Start Google OAuth PKCE `S256` flow (stores `state` in KV) |
| `GET /api/connections/oauth/callback` | Public (state) | Exchanges code, encrypts tokens with AES-GCM, redirects to `/?screen=settings` |
| `POST /api/connections/:id/discover` · `/test` | Required | Discover Google task lists/calendars or verify token health |
| `GET /api/mappings` · `POST /api/mappings` · `PATCH /api/mappings/:id` · `DELETE /api/mappings/:id` | Required | CRUD for tasklist/calendar/sheet/doc mappings |
| `POST /api/mappings/preview-sheet` · `POST /api/mappings/:id/preview` | Required | Read first 5 rows of a Google Sheet for column mapping |
| `GET /api/tasks` · `POST /api/tasks` · `PATCH /api/tasks/:id` · `DELETE /api/tasks/:id` | Required | Task CRUD; completion updates `estimation_stats` |
| `POST /api/tasks/quick-add/parse` | Required | `model_lite` parse (+ deterministic fallback) with server-side calibration |
| `POST /api/tasks/:id/timer/start` · `POST /api/tasks/:id/timer/stop` | Required | Idempotent task timer tracking into `time_entries` |
| `GET /api/accuracy` | Required | Rolling MAE, per-scope factors/bands, 14-point trend, insights |
| `GET /api/today` | Required | Combined payload: today's brief, evening wrap flag, weekly plan, open tasks |
| `GET /api/briefs` · `GET /api/briefs/:date` | Required | List / read stored morning, evening, or weekly briefs |
| `POST /api/briefs/generate` | Required | Manually generate brief (`?type=&date=&force=`) |
| `GET /api/chat/threads` · `GET /api/chat/messages` | Required | List threads and structured turn history + budget counts |
| `POST /api/chat` | Required | Ping-pong intake agent turn (SSE stream: `status`/`message`/`error`/`done`) |
| `POST /api/chat/proposal/confirm` | Required | Execute confirmed plan writes (local tasks + Google Tasks/Calendar/Sheets) |
| `POST /api/tools/webfetch` | Required | SSRF-guarded fetch → readable text (20 KB cap) |
| `POST /api/gmail/sync` · `POST /api/gmail/send` | Required | IMAP unread fetch (KV-cached 10m) and confirm-only SMTP send with `copy_draft` fallback |
| `GET /api/files` · `POST /api/files` · `GET /api/files/:id` · `DELETE /api/files/:id` | Required | R2 file upload, quota listing (10 GB cap), read, delete |
| `GET /api/push/public-key` | Required | Returns `VAPID_PUBLIC_KEY` and configuration flag |
| `POST /api/push/subscribe` · `DELETE /api/push/subscribe` · `POST /api/push/test` | Required | Manage push subscriptions and send empty-payload test tick |

---

## 6. EWMA Time-Estimation Engine (`worker/lib/estimator.ts`)

Cadence implements a lightweight online-learning loop in **log ratio space**:

- **Scope key:** `category:{normalized_category}:z{bucket}` where complexity maps `1–2 → 2`, `3 → 3`, `4–5 → 4`. Global fallback scope is `category:*:z*`.
- **Hyperparameters:** `α = 0.35`, initial variance `0.25`, cold-start threshold `n < 3`.
- **Prediction:**
  - If `n_scope >= 3`: use `μ = μ_scope`, `var = var_scope`, `σ = sqrt(max(0.01, var))`.
  - Otherwise: fall back to global `μ_global` (or `0` if empty), `var = max(var_global, 0.25)`, widen band with `σ = max(baseSigma, 0.5)`.
  - Calibrated estimate: `E_cal = round(E_raw * exp(μ))`, shown range `[round(E_cal * exp(-σ)), round(E_cal * exp(+σ))]`.
- **Online update on task completion (actual minutes `A`, raw estimate `E_raw`):**
  ```text
  x       = ln(max(1, A) / max(1, E_raw))
  μ'      = (1 - 0.35) * μ + 0.35 * x
  var'    = (1 - 0.35) * var + 0.35 * (x - μ')^2
  n'      = n + 1
  reward  = -|x|
  errFact = exp(|x|)   // goal: <= 1.2x
  ```
  Both the specific scope row and the global fallback row are updated and persisted to D1 `estimation_stats`.

---

## 7. CI/CD Workflows (`.github/workflows/`)

| Workflow | Trigger | What It Does | Required Secrets |
| --- | --- | --- | --- |
| [`deploy.yml`](../.github/workflows/deploy.yml) | Push/PR to `main`, `workflow_dispatch` | `npm ci`, `typecheck`, `test` (Vitest), `unslop-mcp audit src --fail-under 90`, `vite build`; deploys to Cloudflare Workers + verifies `/api/health` on `main` only | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |
| [`apk.yml`](../.github/workflows/apk.yml) | Push tag `v*`, `workflow_dispatch` | JDK 17 + Android API 36 + `-Xmx2g` Gradle release build, `zipalign`, `apksigner`, artifact upload; attaches APK to GitHub Release on tags | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD` |
| [`docs-pages.yml`](../.github/workflows/docs-pages.yml) | `workflow_dispatch` (manual) | Copies `docs/*.md`, `README.md`, `TODO.md`, `PROGRESS.md`, `scripts/smoke.md` into `_site/` with a dark-amber HTML portal and deploys to GitHub Pages | None (enable Pages → Source: **GitHub Actions** first) |

---

## 8. Quality Gates & Verification

```bash
npm run typecheck                             # DOM + Worker strict TS checks
npm run test                                  # Vitest (35 tests across 9 files)
npx -y unslop-mcp audit src --fail-under 90   # 100/100 Grade A+ (0 violations)
npm run build                                 # Vite prod build (initial JS ~88 kB gz)
```

For end-to-end manual verification on laptop and Android, follow [`scripts/smoke.md`](../scripts/smoke.md).
