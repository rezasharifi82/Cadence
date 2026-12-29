# AGENTS.md — Cadence

Canonical spec: [`SPEC.md`](SPEC.md). Task list: [`TODO.md`](TODO.md). Log: [`PROGRESS.md`](PROGRESS.md).

## Mission

Cadence is a single-user personal AI life-planner for a student, delivered as both an installable **PWA** and an **Android APK** (Bubblewrap TWA) from one codebase:

- Ping-pong Gemini chat that asks one clarifying question at a time (max 5), proposes editable plan cards, and writes confirmed items to user-configured Google Tasks, Calendar, and Sheets.
- Fast task list with quick-add, timers, completion actuals, and an online-learning (EWMA in log space) time estimator visible on the Accuracy screen.
- Cinematic, scroll-scrubbed **Morning Brief** and nightly **Wrapped** (plus Sunday weekly plan), dark-paper aesthetic with a single warm amber accent (`#E8B14E`), enforced by `cinematic-scroll`, `AntiSlopUI`, and `unslop-mcp` (`>= 90`).
- User-managed multi-account connections (Google OAuth, Gmail via IMAP + App Password, ntfy, local files in R2, server-side web fetch).

## Hard Constraints

1. **$0 budget.** Free tiers only (Gemini AI Studio, Cloudflare Workers/D1/KV/R2 Free, Google APIs, GitHub Actions Free, Bubblewrap). Stop and ask before anything requiring payment.
2. **Host machine.** Ubuntu, 12 GB RAM, i3 10th-gen. Gradle `-Xmx2g`, no Android emulator (physical phone only), Vite production builds only.
3. **Secrets hygiene.** Never commit secrets, never print credentials to logs, never expose `GEMINI_API_KEY` client-side. All model calls go through the Worker.
4. **Credential gates.** Stop and ask the user with click-by-click instructions at every gate in `SPEC.md` Section 15 (Gates 1–7). Never invent IDs, keys, spreadsheet IDs, or emails.
5. **Single-user auth.** PIN-based login with signed HttpOnly session cookie. No multi-tenant accounts.
6. **Free-tier survival.** Batch, cache (15-min KV snapshot), deduplicate, and enforce daily `budget_rpd` via `agent_runs`. On 429: 2 retries with backoff + jitter → downgrade to `model_lite` → honest queued UI state.
7. **Data safety.** Encrypt OAuth tokens and Gmail app passwords at rest with AES-GCM (WebCrypto, secret key in Worker). Every view must have loading, empty, error, and offline states.

## Architecture & Stack Summary

- **Single Cloudflare Worker** (`worker/index.ts`, Hono) serves Static Assets (PWA), `/api/*`, and one cron trigger (`*/15 * * * *`).
- **Bindings:** D1 (source of truth for app data), KV (encrypted tokens + session/context cache only — ~1k writes/day limit), R2 (uploaded local files, 10 GB cap).
- **Frontend:** Vite + React + strict TypeScript + Tailwind CSS v4 + CSS custom-property tokens + GSAP/ScrollTrigger (code-split, honors `prefers-reduced-motion`) + hand-rolled Service Worker (empty-payload VAPID push + offline queue).
- **Google integrations:** OAuth (`In production`, unverified — avoids 7-day expiry) with sensitive scopes only (Tasks, Calendar, Sheets, Docs readonly, `drive.file`). **Never** use `gmail.readonly` OAuth; Gmail uses IMAP + App Password via `cloudflare:sockets` `connect()` + `postal-mime` (SMTP port 465 or copy-draft fallback).
- **Android APK:** `@bubblewrap/cli` TWA pointing at the deployed Worker HTTPS URL with `/.well-known/assetlinks.json`.
- **Quality gates:** `npm run build`, `tsc --noEmit`, Vitest (estimator, intake state machine, token crypto, cron dedupe), `npx -y unslop-mcp audit . --fail-under 90`.

## Phase Discipline

- Follow `SPEC.md` Section 14 (`P0` → `P10`) in strict order. Never skip, reorder, or silently drop a requirement.
- Tick a phase in `TODO.md` only when its DoD is fully met.
- After each phase: commit with `phase(N): <what>`, update `PROGRESS.md` (what was built, open items, decisions made), and re-read the next phase in `SPEC.md`.
- If blocked, record the blocker in `PROGRESS.md` and ask the user.
