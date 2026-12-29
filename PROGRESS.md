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
