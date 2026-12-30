# PROGRESS.md — Cadence Build Log

Tracks completed phases, open items, blockers, and decisions made.

## P0 — Boot (Complete — 2026-12-30)

### What was built
- Initialized git repository at `cadence/` on branch `main`.
- Verified Node `v22.22.1` (>= 22) and installed `wrangler` globally (`4.177.0` at `/home/mreza/.npm-global/bin/wrangler`).
- Created repository bootstrap files:
  - `SPEC.md` — verbatim copy of the full Cadence specification (Sections 0–19).
  - `AGENTS.md` — concise 1-page guide (mission, hard constraints, architecture summary, phase discipline, pointers).
  - `TODO.md` — Section 14 Journey Path (`P0`–`P10`) and Section 17 Global Definition of Done.
  - `PROGRESS.md` — this build log.
  - `.gitignore` — ignores `node_modules/`, `dist/`, `.wrangler/`, `.dev.vars`, `.env`, `.env.*`, keystores, APK/AAB artifacts, `.DS_Store`, `coverage/`.

### Decisions made
- Preserved the complete user specification verbatim in `SPEC.md` so `AGENTS.md` can reference it locally inside the repo.
- Added `.gitignore` up front for secrets hygiene (`.dev.vars`, `.env*`, `*.keystore`, `*.jks`, `*.apk`, `*.aab`).

### Environment note
- `/home/mreza/.npm-global/bin` is not on the default non-interactive `PATH` in this shell; `wrangler` ran via `/home/mreza/.npm-global/bin/wrangler`. Adding `/home/mreza/.npm-global/bin` to shell `PATH` is recommended for interactive use.
- Wrangler displayed a banner recommending `cf` 1.0 alongside Wrangler; sticking with `wrangler` as specified unless the user opts in to `cf`.

### Open / Next
- **Next phase:** **P1 — Read the style + research sources** (fetch/read `cinematic-scroll` `SKILL.md`, `AntiSlopUI` `SKILL.md`, `unslop` docs; re-check Gemini rate-limit & Cloudflare limits; write `docs/design-notes.md`). No credential gate required for P1.
- **Upcoming gate:** **Gate 1 (Cloudflare, for P2)** — user runs `wrangler login` and confirms their Cloudflare account.

## P1 — Read the style + research sources (Complete — 2026-12-30)

### What was read & built
- Read `Motionsites-AI/cinematic-scroll`: `SKILL.md`, `references/craft.md`, `references/prompts/renaissance-film.md`, and `references/prompts/energy-fibres.md` (all-code, no-video model).
- Installed `Vanszs/AntiSlopUI` globally (`npx -y skills add Vanszs/AntiSlopUI -g -y --no-telemetry` → `~/.agents/skills/antislop-design`) and read `SKILL.md` (v3.0.0) plus `references/animation.md` and `references/typography.md`.
- Inspected `avivgerz-hue/unslop` (`unslop-mcp` v2.1.2) via npm metadata, CLI `--help`/`presets`, and GitHub `README.md` (72 `SLOP-*` rules across 7 pillars, 10 studio archetypes).
- Re-verified Gemini API free-tier limits and Cloudflare Workers/D1 Free limits via web search.
- Wrote `docs/design-notes.md` — concise 1-page craft contract citing concrete rules from all three sources, mapped to Cadence's tokens/type/motion/copy, plus verified platform limits.

### Research deltas vs. `SPEC.md`
- **Gemini `gemini-2.5-flash` retired Dec 1, 2026:** requests targeting `gemini-2.5-flash` now reroute to `gemini-3.5-flash-lite`. Configurable `model_primary`/`model_lite` in Settings (and checking `aistudio.google.com/rate-limit` at Gate 2) is essential.
- **Cloudflare Workers & D1 Free:** Confirmed unchanged — Workers 100k req/day, 10 ms CPU, 128 MB RAM, 50 subrequests; D1 5M row reads/day, 100k row writes/day (enforced, resets 00:00 UTC), 500 MB/db, 5 GB/account, 10 DBs.

### Decisions made
- Installed `AntiSlopUI` globally (`-g`) so the project repository stays clean with no extra vendored skill files.
- Adopted `energy-fibres` (code/canvas, no video) + `craft.md` eased scroll-playhead mechanics for Today and Wrapped, paired with `linear-precision`/`swiss-editorial` restraint from `unslop`.

### Open / Next
- **Blocked on Gate 1 (Cloudflare):** User needs to run `wrangler login` (or `/home/mreza/.npm-global/bin/wrangler login`) and confirm their Cloudflare account before **P2 — Cloudflare skeleton** can create D1/KV/R2 resources and deploy/test Worker secrets.

## P2 — Cloudflare skeleton (Complete — 2026-12-30)

### What was built
- **Cloudflare resources (Free tier):**
  - D1 database `cadence-db` (`8c55cd1b-8969-47a1-928a-447a87cdd5b8`, region `WEUR`).
  - KV namespace `cadence-kv` (`113b507b03364991b8c14f42cc0043a6`).
  - R2 bucket `cadence-files` (enabled by user in dashboard).
- **Config & schema:**
  - `wrangler.jsonc` binding `DB`, `KV`, `FILES`, `ASSETS` (SPA fallback, `run_worker_first` for `/api/*` and `/.well-known/*`), and single cron `*/15 * * * *`.
  - `migrations/0001_init.sql` (exact 10 tables + 2 indexes from `SPEC.md` §5) applied **locally and remotely**.
  - Local `.dev.vars` generated with `openssl` (`SESSION_SECRET`, `TOKEN_ENC_KEY`, `APP_PIN=123456`), mode `600`, gitignored.
- **Worker backend (`worker/`):** Hono router with `/api/health`, `/api/auth/login`, `/api/auth/logout`, `/api/me`, `/api/settings` (GET/PUT), `/.well-known/assetlinks.json`, static asset fallback, P2 cron stub; WebCrypto AES-GCM-256 token vault (`worker/lib/crypto.ts`) and HMAC-SHA256 session cookies (`worker/lib/session.ts`).
- **Placeholder PWA shell (`design/`, `public/`, `src/`):** Dark-paper + warm-amber tokens (`design/tokens.css`), `manifest.webmanifest`, SVG icon, PIN login view with loading/error/offline states, and 7-tab shell (`Today`, `Chat`, `Tasks`, `Week`, `Wrapped`, `Accuracy`, `Settings`).
- **Tests:** `tests/crypto.test.ts` (6 passing Vitest unit tests covering AES-GCM round-trip/tamper/wrong-key and HMAC session sign/verify/tamper/expiry).

### Verification
- `npm run typecheck` passed (both `tsconfig.json` and `tsconfig.worker.json`).
- `npm run test` passed (`6 passed (6)`).
- `npm run build` passed (`dist/assets/index-*.js` ~`72.08 kB` gzip, well under `250 KB` budget).
- Local D1 verified: all 10 app tables present.
- `wrangler dev --port 8787` end-to-end `curl` checks passed (`/`, `/api/health`, `/api/me` 401→login→200→settings→assetlinks→logout→401).

### Decisions made
- Split TypeScript checking into `tsconfig.json` (DOM/React) and `tsconfig.worker.json` (`@cloudflare/workers-types`) so strict typing covers both without type collisions.
- Kept `.dev.vars` local only with `chmod 600`; remote secrets (`SESSION_SECRET`, `TOKEN_ENC_KEY`, `APP_PIN`, `GEMINI_API_KEY`) will be uploaded via `wrangler secret put` before remote deploy.

### Open / Next
- **Blocked on Gate 2 (Gemini API key):** User creates a free AI Studio API key, puts `GEMINI_API_KEY` into `.dev.vars`, and reports the free **RPD** limit + available Flash/Flash-Lite model IDs from `aistudio.google.com/rate-limit` before **P3 — Gemini proxy + chat core**.

## P3 — Gemini proxy + chat core (Complete — 2026-12-30)

### What was built
- **Gemini REST proxy (`worker/gemini/client.ts`):**
  - Calls `generateContent` server-side with `x-goog-api-key` (never exposed to the client).
  - Enforces daily Pacific-day `budget_rpd` counter via `agent_runs` (refuses calls when exhausted).
  - 429/503 resilience: up to 2 retries with exponential backoff + jitter on `model_primary`, then automatic downgrade to `model_lite`, returning `RATE_LIMITED` (queued UI state) if both fail.
  - Logs every attempt (`purpose`, `model`, `input_tokens`, `output_tokens`, `ok`, `latency_ms`) to `agent_runs`.
- **Ping-pong intake state machine (`worker/gemini/intake.ts`):**
  - Verbatim Cadence intake system prompt (`SPEC.md` §7.2), `INTAKE_RESPONSE_SCHEMA` JSON structured output, `countQuestionsAsked`, and `normalizeIntakeTurn` with hard enforcement of the 5-question cap (never emits a 6th question; coerces to editable proposal with explicit assumptions).
- **Routes (`worker/routes/chat.ts`, `worker/routes/settings.ts`):**
  - `GET /api/chat/threads`, `GET /api/chat/messages?thread_id=`, `POST /api/chat` (SSE streaming `status`/`message`/`error`/`done`), `POST /api/chat/proposal/confirm` (records confirmed draft; external writes arrive in P5).
  - Updated default `model_lite` to `gemini-flash-lite-latest` (verified live on the user's account alongside `gemini-flash-latest`).
  - Added `POST /api/settings/test-model` for one-shot model validation.
- **UI (`src/screens/ChatScreen.tsx`, `src/screens/SettingsScreen.tsx`, `src/App.tsx`):**
  - Chat thread switcher, `Q n/5` counter, daily AI budget badge, tappable hint-chips, editable proposal cards (title, subtasks, minutes, category, complexity, due, destination chips `Tasks`/`Calendar`/`Sheet`, add/remove subtask, Confirm/Cancel), SSE streaming indicator, and offline/429 queued retry banner.
  - Settings screen for `model_primary`, `model_lite`, `budget_rpd`, `tz`, `brief_time`, `wrap_time`, plus live `Test` buttons for each model.
- **Tests (`tests/intake.test.ts`, `tests/gemini-client.test.ts`):**
  - Added 8 Vitest tests covering question counting, 5-question cap coercion, proposal sanitization, 429 retry-success, 429→lite downgrade, dual-429 `RATE_LIMITED`, and `BUDGET_EXHAUSTED` pre-flight blocking.

### Verification
- `npm run typecheck` passed (DOM + Worker configs).
- `npm run test` passed (`14 passed (14)` across 3 test files).
- `npm run build` passed (`76.59 kB` gzip JS, well under `250 KB` budget).
- Live `wrangler dev` + real `GEMINI_API_KEY` smoke check passed:
  - `POST /api/chat` ("I need to prep for my databases exam") streamed `text/event-stream` (`200 OK`) returning structured `kind: "question"`, `text: "When is your databases exam?"`, `topic: "deadline"`, and 4 tappable chips.
  - `GET /api/chat/messages?thread_id=...` returned both user and agent rows + `budget: { used: 1, limit: 60, remaining: 59 }`.
  - Local D1 `agent_runs` recorded `chat | gemini-flash-latest | ok=1 | 456 in / 89 out | 12938 ms`.

### Open / Next
- **User note:** Whenever you check `https://aistudio.google.com/rate-limit`, you can adjust `budget_rpd` directly in Settings (currently defaulted to `60`).
- **Next phase:** **P4 — Task engine + estimator** (no credential gate required).

## P4 — Task engine + estimator (Complete — 2026-12-30)

### What was built
- **EWMA time-estimation engine (`worker/lib/estimator.ts`):**
  - Exact `SPEC.md` §8 math: `category:{cat}:z{2|3|4}` + global fallback `category:*:z*`, `α = 0.35`, cold-start global fallback + widened band when `n < 3`, EWMA updates in log space (`mu_log_ratio`, `var_log_ratio`, `reward = -|x|`, `errorFactor = e^{|x|}`), prompt calibration summary, and plain-language insights.
- **Backend routes (`worker/routes/tasks.ts`, `worker/routes/accuracy.ts`, `worker/index.ts`, `worker/routes/chat.ts`):**
  - Full tasks CRUD (`GET`/`POST`/`PATCH`/`DELETE /api/tasks`), `POST /api/tasks/quick-add/parse` (`model_lite` + deterministic local fallback + server-side calibration), idempotent timer endpoints (`POST /api/tasks/:id/timer/start` and `/stop`), automatic EWMA calibration update when completing tasks with logged/supplied actual minutes, and `GET /api/accuracy` (rolling MAE, per-scope factors/bands, 14-point trend, insights).
  - Injected live `estimation_stats` calibration summary into the chat intake system prompt (`worker/routes/chat.ts`).
- **UI (`src/screens/TasksScreen.tsx`, `src/screens/AccuracyScreen.tsx`, `src/App.tsx`):**
  - Quick-add bar with calibrated confirm card, grouped Today/Next/Done lists, live `mm:ss` timer, task detail `<dialog>` editor, and completion actuals `<dialog>` prompt (`15/30/45/60m` chips + custom input).
  - Accuracy screen with KPI cards, plain-language insights, inline SVG 14-point trend chart with `1.2×` goal line, and per-scope calibration table.
- **Tests (`tests/estimator.test.ts`):** 4 new Vitest tests covering bucketing, cold-start fallback/band widening, exact single-step EWMA update, and 5-task upward adaptation.

### Verification
- `npm run typecheck` passed (DOM + Worker configs).
- `npm run test` passed (`18 passed (18)` across 4 test files).
- `npm run build` passed (`81.00 kB` gzip JS, well under `250 KB` budget).
- Live `wrangler dev` smoke check passed:
  - Quick-add parse (`model_lite`, `fallback: false`): `"Review database normalization chapter 4"` → `study`, `z3`, `raw 60m`, cold-start band `36–99m`, `suggest_calendar_block: true`.
  - 5-task adaptation (`raw=30m`, `actual=45m`): `30m → 35m → 38m → 40m → 42m → #6 est_cal=43m` (`factor=1.431`, `coldStart: false`).
  - Timer start/stop recorded `42 min`.
  - `GET /api/accuracy` returned `"Your estimates for study / complexity z3 run 43% over (×1.43) — corrected automatically."` and 5 trend points.
  - Cleaned up synthetic smoke tasks and reset synthetic `estimation_stats`.

### Open / Next
- **Blocked on Gate 3 (Google Cloud + OAuth):** User creates Google Cloud project, enables Tasks/Calendar/Sheets/Docs APIs (no Gmail API), creates Web OAuth client with local redirect URI `http://127.0.0.1:8787/api/connections/oauth/callback`, and puts `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` into `.dev.vars` before **P5 — Google connections**.

## P5 — Google connections (Complete — 2026-12-30)

### What was built
- **Google OAuth PKCE + encrypted token vault (`worker/google/oauth.ts`, `worker/types.ts`):**
  - Exact sensitive-only scopes (`SPEC.md` §9.1 — zero `gmail.*` scopes).
  - PKCE `S256`, state stored in KV (`600s` TTL), tokens encrypted at rest via AES-GCM-256 (`TOKEN_ENC_KEY`), refresh-token preservation on reconnect, auto-refresh on expiry or `401`, and automatic `status = 'needs_reauth'` + `GoogleReauthError` on `invalid_grant`/revocation.
- **Google API clients (`worker/google/apis.ts`):**
  - Tasks (`listTaskLists`, `insertGoogleTask`, `completeGoogleTask`), Calendar (`listCalendars`, `listCalendarEvents`, `insertCalendarEvent`), Sheets (`extractSpreadsheetId`, `columnLetterToIndex`, `buildSheetRowValues`, `getSpreadsheetMeta`, `previewSheetRows`, `appendSheetRow`), and Docs (`readGoogleDocText`).
- **Transactional-ish proposal executor (`worker/google/executor.ts`):**
  - Inserts local calibrated tasks, executes Google Tasks / Calendar / Sheet writes using real mapped destinations, stores `external_refs`, and isolates per-item failures (e.g. expired Calendar token never blocks Tasks writes).
- **Routes (`worker/routes/connections.ts`, `worker/routes/mappings.ts`, `worker/index.ts`, `worker/routes/chat.ts`):**
  - Connection CRUD, OAuth start/callback, resource discovery, connection test, mapping CRUD, sheet preview (5 rows). Never exposes `encrypted_blob`.
  - Chat intake prompt now receives real mappings + top 10 open tasks; `POST /api/chat/proposal/confirm` now runs `executeConfirmedProposal` and records the recap with external links and per-item failures.
- **UI (`src/App.tsx`, `src/screens/SettingsScreen.tsx`):**
  - Global `needs_reauth` banner with Reconnect button below `<header>`, `?screen=settings` deep-link support for OAuth callback.
  - Connections manager (add/connect/reconnect/test/remove Google accounts) and Mappings wizard (discover task lists & calendars, preview Google Sheet first 5 rows & map column letters).
- **Tests (`tests/google-oauth.test.ts`):** 5 new Vitest tests covering no-Gmail-scope invariant, PKCE generation, sheet ID extraction, sparse column mapping, and executor per-item error isolation.

### Verification
- `npm run typecheck` passed (DOM + Worker configs).
- `npm run test` passed (`23 passed (23)` across 5 test files).
- `npm run build` passed (`83.65 kB` gzip JS, well under `250 KB` budget).
- Live `wrangler dev` smoke check passed:
  - `POST /api/connections` → `GET /api/connections/:id/oauth/start` produced valid `accounts.google.com` PKCE `S256` offline URL with `redirect_uri=http://127.0.0.1:8787/api/connections/oauth/callback` and `has gmail scope: false`.
  - `needs_reauth` status returned in `/api/connections` with `encrypted_blob` never exposed.
  - Synthetic smoke connection cleaned up.

### Open / Next
- **User live click-through pending:** Run `npm run worker:dev`, open `http://127.0.0.1:8787`, log in (`123456`), connect Google in **Settings → Connections**, map a Task list / Calendar / Sheet, and confirm a chat proposal to test real Google writes and optional revoke → `needs_reauth` banner.
- **Blocked on Gate 4 (Gmail App Password):** For **P6 — Gmail + files + web**, enable 2-Step Verification and create a Gmail App Password named `Cadence` (entered in Settings → Connections in P6 — never pasted into chat).

## P6 — Gmail + files + web (Complete — 2026-12-30)

### What was built
- **Dependencies:** Installed `postal-mime`.
- **Gmail IMAP + SMTP over `cloudflare:sockets` (`worker/imap/client.ts`, `worker/imap/smtp.ts`):**
  - Read-only `EXAMINE INBOX` → `SEARCH UNSEEN SINCE <14d>` → capped `BODY.PEEK[]<0.12288>` parsed with `PostalMime` (text capped at 8 KB, max 30 messages, 1 retry on transient socket error, header-only graceful degradation). Never deletes or labels messages.
  - Deliberate confirm-only SMTP (`smtp.gmail.com:465`, TLS) returning `{ sent: false, fallback: 'copy_draft', draft, error }` if SMTP fails on Workers.
- **Webfetch (`worker/lib/webfetch.ts`, `worker/routes/tools.ts`):**
  - `POST /api/tools/webfetch` with SSRF guard (`isSafePublicUrl` blocking localhost/private IPs/non-http schemes), HTML script/style stripping, entity decoding, `10s` timeout, and `20 KB` cap.
- **R2 Files (`worker/routes/files.ts`):**
  - `POST /api/files` (multipart up to 10 MB, stores original + `files_text/${id}.txt` for `.md/.csv/.txt/.json/.html/.xml/.log` or supplied `extracted_text`), `GET /api/files` (with `include: ['customMetadata', 'httpMetadata']` + 10 GB quota usage), `GET /api/files/:id`, `DELETE /api/files/:id`.
- **Gmail routes (`worker/routes/gmail.ts`):** `POST /api/gmail/sync` (KV-cached 10 min) and `POST /api/gmail/send` (requires `confirmed: true`).
- **Chat integration (`worker/routes/chat.ts`, `worker/gemini/intake.ts`, `worker/gemini/client.ts`):**
  - Auto-fetches up to 2 pasted URLs, queries Gmail unread cache/IMAP on mail-related prompts, and injects R2 file list + matching text excerpts (up to 8 KB). Added direct-answer exception to intake prompt and `25s` timeout on Gemini `fetch`.
- **UI (`src/screens/SettingsScreen.tsx`, `src/screens/ChatScreen.tsx`):**
  - Added Gmail IMAP + App Password form, Sync unread button, Compose & Confirm-Send email panel with copy-draft fallback, and R2 Files upload/usage/remove section. Added `"What's unread in my Gmail?"` starter prompt in Chat.
- **Tests (`tests/webfetch-and-imap.test.ts`):** 5 new Vitest tests covering SSRF blocking, HTML-to-text extraction/truncation, IMAP string escaping, `SEARCH` ID parsing, and `SINCE` date formatting.

### Bugs caught & fixed during live verification
- Cloudflare R2 `list()` omits `customMetadata` unless `include: ['customMetadata', 'httpMetadata']` is passed; added it in `worker/routes/files.ts` so `hasText` evaluates accurately for chat excerpts.
- Added a direct-answer rule in `buildIntakeSystemPrompt` so factual questions about attached files/URLs/Gmail return `kind: "ack"` answers instead of asking clarifying questions.
- Added `AbortSignal.timeout(25_000)` to Gemini requests in `worker/gemini/client.ts`.

### Verification
- `npm run typecheck` passed (DOM + Worker configs).
- `npm run test` passed (`28 passed (28)` across 6 test files).
- `npm run build` passed (`85.55 kB` gzip JS, well under `250 KB` budget).
- Live `wrangler dev` checks passed:
  - `POST /api/tools/webfetch` (`https://example.com`) → `title="Example Domain"`, `172 chars`.
  - R2 upload/list/read (`exam-notes.md` with `hasText: true`, `grades.csv`).
  - Live Chat Q&A (`"What does exam-notes.md say about Chapter 4?"`) → `(gemini-flash-latest, ack): Chapter 4 covers BCNF and 3NF normalization.`
  - Live Chat URL summary (`"Summarize https://example.com"`) → summarized Example Domain accurately.
  - Also observed live `429 → gemini-flash-lite-latest` downgrade succeeding cleanly during testing.
  - Deleted synthetic R2 test files cleanly.

### Open / Next
- **User live Gmail check:** Enter your Gmail address and 16-character App Password in **Settings → Connections → Add Gmail (IMAP + App Password)**, click **Sync unread**, and ask Chat `"What's unread in my Gmail?"`.
- **Next phase:** **P7 — Cron intelligence: briefs, wraps, weekly** (no credential gate).

## P7 — Cron intelligence: briefs, wraps, weekly (Complete — 2026-12-30)

### GitHub remote wired
- Connected `origin` → `https://github.com/rezasharifi82/Cadence.git`, merged initial `LICENSE`/`README.md` commit cleanly (`--allow-unrelated-histories`), and pushed `P0`–`P6` to `main` (`ff01248`).

### What was built
- **Timezone-aware cron scheduler (`worker/cron/scheduler.ts`):**
  - `getLocalTimeParts`, `parseHHMM`, `isInWindow`, `evaluateCronTriggers` (morning brief, evening wrap, Sunday weekly plan), and `runScheduledCron` with strict `(date, type)` dedupe against D1.
  - Wired into `worker/index.ts` `scheduled()` handler (single `*/15 * * * *` cron trigger).
- **Brief pipelines (`worker/cron/briefs.ts`):**
  - Follows `SPEC.md` §11.4 JSON schema with budget guard (postpones cleanly when `budget_rpd` hit) and deterministic fallbacks when Gemini is unavailable:
    - Morning brief (4 scenes: `hero`, `timeline`, `task` First move, `risk`).
    - Evening wrap (6 scenes: `hero`, `stat` completed, `stat` focus minutes by category, `stat` accuracy, `stat` streak, `share` card).
    - Weekly plan (7 `week_day` scenes over next 7 days).
- **Routes (`worker/routes/briefs.ts`):** `GET /api/today`, `GET /api/briefs`, `GET /api/briefs/:date`, `POST /api/briefs/generate?type=&date=&force=`.
- **Cinematic UI & lazy code-splitting (`src/motion/useScrollScrub.ts`, `src/screens/TodayScreen.tsx`, `src/screens/WrappedScreen.tsx`, `src/screens/WeekScreen.tsx`, `src/App.tsx`):**
  - `useScrollScrub` hook implementing `cinematic-scroll` exponential follow (`s += (goal - s) * (1 - exp(-dt/120))`) forward & backward, reading plateaus, and instant `prefers-reduced-motion` static fallback.
  - `TodayScreen`: sticky 4-scene scroll film + compact open-task list below.
  - `WrappedScreen`: 6-scene nightly recap with scrubber, Play/Pause auto-advance, past wraps selector, and local `<canvas>` 1080×1350 PNG share card download.
  - `WeekScreen`: 7-day plan with drag-free tap-to-reschedule (`PATCH /api/tasks/:id`).
  - All three screens lazy-loaded via `React.lazy()`.
- **Scripts & tests (`scripts/force-brief.ts`, `scripts/force-wrap.ts`, `tests/cron.test.ts`):** 4 new Vitest tests covering TZ conversion, 15-min windows, Sunday weekly triggers, and cron dedupe.

### Verification
- `npm run typecheck` passed (DOM + Worker configs).
- `npm run test` passed (`32 passed (32)` across 7 test files).
- `npm run build` passed (`index.js` `86.09 kB` gz; lazy chunks: `TodayScreen` `2.65 kB`, `WrappedScreen` `2.88 kB`, `WeekScreen` `1.39 kB`, `useScrollScrub` `0.72 kB`).
- Live `wrangler dev` smoke check passed:
  - Morning brief created (`4` scenes), re-run without `force` returned `deduplicated: true`.
  - Evening wrap created (`6` scenes), weekly plan created (`7` scenes).
  - `GET /api/today` returned `hasBrief=true, hasEveningWrap=true`.
  - D1 uniqueness verified: `cnt = 1` for each of `morning`, `evening`, `weekly`.

### Open / Next
- **Blocked on Gate 5 (Deploy URL + Push):** User confirms production domain (`cadence.<subdomain>.workers.dev` or custom domain) and production `APP_PIN` before **P8 — Notifications + PWA polish** deploys remotely and configures VAPID Web Push + Service Worker + `unslop` audit.

## P8 — Notifications + PWA polish (Complete — 2026-12-30)

### What was built
- **PWA icons & manifest:** Generated crisp `192×192`, `512×512`, and `512×512` maskable PNG icons (`public/icons/`) matching `#0B0B0D` + `#E8B14E` and updated `public/manifest.webmanifest` (`id: "/"`, `display: "standalone"`).
- **VAPID Web Push + `ntfy.sh` fallback (`worker/push/vapid.ts`, `worker/routes/push.ts`, `worker/cron/scheduler.ts`):**
  - Pure WebCrypto ECDSA P-256 (`ES256`) JWT signing for empty-payload Web Push ticks (`TTL: 86400`), automatic `404`/`410` stale subscription cleanup, optional `ntfy.sh` backup channel, and `briefs.pushed_at` tracking.
  - Endpoints: `GET /api/push/public-key`, `POST/DELETE /api/push/subscribe`, `POST /api/push/test`.
  - Hooked `notifyBriefReady` into `runScheduledCron`.
- **Service Worker & offline queue (`public/sw.js`, `src/lib/offlineQueue.ts`, `src/main.tsx`, `src/screens/TasksScreen.tsx`, `src/screens/SettingsScreen.tsx`):**
  - Precaches app shell, cache-first `/assets/*` & `/icons/*`, network-first with cache fallback for `/api/today` and `/api/briefs*`.
  - `push` handler fetches fresh `/api/today` headline for rich notification; `notificationclick` deep-links to `/?screen=today`.
  - LocalStorage offline queue for task completion toggles with auto-flush on `online` reconnect and visible queued-count banner.
  - Added **Enable push**, **Send test push**, and optional **`ntfy.sh` topic** controls in Settings.
- **Tests (`tests/push-and-offline.test.ts`):** Verified WebCrypto P-256 ES256 JWT signing & signature verification.
- **Anti-slop polish (`unslop-mcp`):** Remediated typography tracking tokens, `motion-reduce:transition-none`, explicit `focus-visible`/`active`/`hover`/`disabled` states, container bounds, and `aria-label` attributes across `src/`. Achieved **`100/100 (Grade A+)`** across all 7 pillars with **0 violations**.

### Live deployment & secrets
- **Live URL:** `https://cadence.sharifi-mohammadreza2002.workers.dev` (Version ID `b75613c6-200d-4920-8d5b-387553772d74`, startup `11 ms`, bundle `389.51 KiB` / `99.02 KiB` gz, cron `*/15 * * * *`).
- Generated fresh random 6-digit production `APP_PIN` + P-256 VAPID keypair (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_JWK`) and stored all secrets locally in `.dev.vars` (`chmod 600`, gitignored — never committed or printed).
- Uploaded all 8 Worker secrets via `wrangler secret put`: `SESSION_SECRET`, `TOKEN_ENC_KEY`, `APP_PIN`, `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_JWK`.

### Verification
- `npm run typecheck` passed.
- `npm run test` passed (`33 passed (33)` across 8 test files).
- `npm run build` passed (`index.js` `88.06 kB` gz — well under `250 KB` budget; lazy chunks split cleanly).
- `npx -y unslop-mcp audit src --fail-under 90` passed: **`100/100 (A+)`**, 0 violations across all 7 pillars.
- Live HTTPS checks on `https://cadence.sharifi-mohammadreza2002.workers.dev`:
  - `GET /` → `200`, `GET /manifest.webmanifest` → `200` (192+512+maskable PNG icons), `GET /sw.js` → `200`, `GET /api/health` → `200` (`d1: true`), `GET /.well-known/assetlinks.json` → `200` (`[]`).
  - `POST /api/auth/login` → `200`, `GET /api/me` → `200`, `GET /api/push/public-key` → `200` (`configured: true`, `keyLen=87`).

### Open / Next
- **Action for user:** Add `https://cadence.sharifi-mohammadreza2002.workers.dev/api/connections/oauth/callback` to your Google Cloud Console OAuth Client's Authorized redirect URIs.
- **Blocked on Gate 6 (Keystore / Android APK):** Ready to build **P9 — APK** (Bubblewrap TWA) once user confirms package ID and keystore backup location.

## P9 — APK (In Progress — Waiting on User Script — 2026-12-30)

### What was prepared (no downloads run by agent)
- Added `worker/lib/assetlinks.ts` + wired `/.well-known/assetlinks.json` in `worker/index.ts` for `com.maresha.cadence` (reads `ASSETLINKS_SHA256` and `ANDROID_PACKAGE_ID`).
- Added unit tests in `tests/assetlinks.test.ts`.
- Updated `.gitignore` to exclude `twa/` Gradle build artifacts, keystores, and APK/AAB binaries.
- Wrote user-run script `scripts/setup-apk-tools.sh` (installs OpenJDK 17 + `@bubblewrap/cli`, initializes & builds `com.maresha.cadence` with `GRADLE_OPTS="-Xmx2g"`, extracts public SHA-256 fingerprint, writes reference file `twa/apk-build-info.txt`).
- Created GitHub Actions workflow `.github/workflows/apk.yml` for tag-based (`v*`) APK builds.

### Waiting on user
- Run `./scripts/setup-apk-tools.sh` locally, back up `twa/android.keystore` + password to password manager, and reply **"done"** so the agent can read `twa/apk-build-info.txt`, set `ASSETLINKS_SHA256` on Cloudflare, and verify `/.well-known/assetlinks.json` live.

### P9 Completed (2026-12-30)
- Installed `@bubblewrap/cli`, Temurin OpenJDK `17.0.21.1`, and Android SDK (`platforms;android-36`, `build-tools;36.0.0`, `platforms;android-34`, `build-tools;34.0.0`) strictly in user space (`~/.bubblewrap/`, zero `sudo`).
- Generated `twa/android.keystore` (RSA 2048, alias `android`, passwords saved silently in `.dev.vars` `chmod 600`) and `twa/twa-manifest.json` (`com.maresha.cadence`, `https://cadence.sharifi-mohammadreza2002.workers.dev`).
- Generated the Android TWA Gradle project via `bubblewrap update --skipVersionUpgrade`, built release APK via `./gradlew assembleRelease --no-daemon -Dorg.gradle.jvmargs="-Xmx2g"` (`BUILD SUCCESSFUL in 2m 42s`), zipaligned, signed, and verified via `apksigner` → `twa/app-release-signed.apk` (`899 KB`).
- Public SHA-256 fingerprint: `8A:55:67:7F:80:DC:22:63:5D:88:53:2C:1F:B0:88:73:E0:27:9D:BB:10:1C:37:A4:31:D4:F3:D8:13:CB:6D:09`.
- Uploaded `ASSETLINKS_SHA256` secret and deployed Worker so `/.well-known/assetlinks.json` serves `com.maresha.cadence` live.
- Updated `.github/workflows/apk.yml` to build/zipalign/sign with API 36 + `-Xmx2g` on `v*` tag pushes.
- **Note:** `twa/android.keystore`, `twa/*.apk`, `twa/app/build/`, `twa/.gradle/`, and `twa/local.properties` stay local/gitignored (back up `twa/android.keystore` + `.dev.vars` to your password manager).

## P10 — CI + hardening + handover (Complete — 2026-12-30)

### What was built
- **CI/CD (`.github/workflows/deploy.yml`, `.github/workflows/apk.yml`):**
  - `deploy.yml`: runs `npm ci`, `npm run typecheck`, `npm run test`, `npx -y unslop-mcp audit src --fail-under 90`, `npm run build`, and deploys via `cloudflare/wrangler-action@v3` whenever `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` GitHub Actions secrets are set.
  - `apk.yml`: tag-triggered (`v*`) Android TWA build, zipalign, sign, and artifact upload using `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, and `ANDROID_KEY_PASSWORD`.
- **Handover documentation:**
  - `docs/secrets.md` — full inventory of local, Cloudflare Worker, GitHub Actions, and D1-encrypted secrets with rotation steps.
  - `docs/runbook.md` — reconnect Google OAuth, rotate Gmail App Password, back up/restore keystore, bump Gemini models/budget, free-tier exhaustion playbook, force brief/wrap CLI usage, and 7-day burn-in checklist.
  - `scripts/smoke.md` — full end-to-end manual smoke checklist for desktop PWA + Android APK.

### Remaining user actions (non-blocking)
- Back up `.dev.vars` and `twa/android.keystore` to your password manager.
- Add `https://cadence.sharifi-mohammadreza2002.workers.dev/api/connections/oauth/callback` to Google Cloud Console OAuth Client Authorized redirect URIs.
- Transfer & sideload `twa/app-release-signed.apk` onto your Android phone and run `scripts/smoke.md`.
- Add GitHub Actions secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and optionally `ANDROID_KEYSTORE_*`) to enable automated CI deploys and tag APK builds.

## Security Hardening + Live Google Sync & Calendar (Complete — 2026-12-30)

- **Worker taken offline** via `wrangler delete --force` (confirmed `HTTP 404`) at user's request while hardening and testing. D1, KV, and R2 data remain intact.
- **Auth & privacy hardening:**
  - Replaced legacy 6-digit PIN auth with **Username + strong random Password** hashed via WebCrypto **PBKDF2-SHA256** (`100,000` iterations, 16-byte random salt, constant-time compare).
  - Generated fresh `AUTH_USERNAME`, `AUTH_PASSWORD`, and `AUTH_PASSWORD_HASH` silently in `.dev.vars` (`chmod 600`).
  - Added KV brute-force rate limiting on `POST /api/auth/login` (5 failed attempts / 15 min per IP → `429` + `Retry-After: 900`).
  - Shortened session cookie TTL from 30 days to **7 days** (`HttpOnly; SameSite=Lax; Secure`).
  - Removed hardcoded personal email from public `/privacy` HTML and ensured `/api/me` returns `email: null`.
- **Google auto-map, Tasks/Sheets import & live Calendar:**
  - Added `worker/google/sync.ts` (`autoDiscoverAndMapConnection`, `syncGoogleTasks`, `importTasksFromSheet`, `fetchLiveCalendarEvents` with 2-min KV cache).
  - Extended `worker/google/apis.ts` (`listGoogleTasks`, `listRecentSpreadsheets` via non-restricted `drive.file`, `readSheetRows`, `deleteCalendarEvent`).
  - Auto-maps primary Calendar + Task List and imports tasks non-fatally inside `completeGoogleOAuth`.
  - Added `POST /api/connections/sync`, `POST /api/mappings/:id/import`, and `worker/routes/calendar.ts` (`GET/POST/DELETE /api/calendar/events`).
  - Wired live Google Calendar events into `GET /api/today` and `POST /api/chat`.
  - Upgraded `TodayScreen`, `WeekScreen`, `TasksScreen`, and `SettingsScreen` with live calendar display, add/delete calendar blocks, **Sync Google**, **Recent Google Sheets** discovery, and **Import tasks** buttons.
- **Verification:**
  - `npm run typecheck`: PASS
  - `npm run test`: **42 passed (42)** across 10 test files (including PBKDF2, 429 rate limit, email-free `/privacy`, 7d cookie, calendar/sync endpoints, no restricted Gmail/Drive scopes)
  - `npx -y unslop-mcp audit src --fail-under 90`: **`100/100 (A+)`**, 0 violations across all 7 pillars
  - `npm run build`: PASS (`index.js` `89.06 kB` gz)
  - Local `wrangler dev --port 8787`: `test:live` **9 passed, 1 skipped (`--with-ai`), 0 failed**; `test:browser` (real headless Chrome) **all 7 tabs + Username/Password login + Settings OAuth redirect URI + zero exceptions/5xx PASS**.
- **Public deployment status:** Intentionally **offline** until user reviews and approves redeploy.
