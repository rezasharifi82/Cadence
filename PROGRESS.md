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
