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
