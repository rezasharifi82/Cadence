# TODO.md — Cadence Journey Path

Rules: tick only when the phase's DoD is fully true. After each phase: commit (message: `phase(N): <what>`), update `PROGRESS.md` (what was built, what's open, decisions made), and re-read `SPEC.md`'s next phase. If a phase is blocked, write the blocker in `PROGRESS.md` and ask the user — never silently skip.

## Phases (Section 14 — strict order)

- [x] **P0 — Boot**
  Create repo `cadence/`; write `AGENTS.md` (1-page: mission + hard constraints + pointer to `SPEC.md`), `TODO.md` (this section), `PROGRESS.md`. Node >=22, wrangler installed (`npm i -g wrangler`).
  *DoD:* repo exists, files written, `wrangler --version` works.

- [x] **P1 — Read the style + research sources**
  Clone/fetch and actually read: cinematic-scroll `SKILL.md`, AntiSlopUI `SKILL.md` (`npx skills add Vanszs/AntiSlopUI`), unslop docs. Re-check Gemini rate-limit page and Cloudflare limits (Section 2). Write a 1-page `docs/design-notes.md` distilling rules you'll enforce.
  *DoD:* `design-notes.md` exists and cites concrete rules from all three sources.

- [x] **P2 — Cloudflare skeleton** *(Gate 1: Cloudflare)*
  Worker + Hono, static assets placeholder PWA, D1 created + migrations applied, KV + R2 bound, `wrangler dev` runs, PIN auth + session works.
  *DoD:* local dev serves app shell; `/api/me` returns user after PIN login; D1 tables exist.

- [x] **P3 — Gemini proxy + chat core** *(Gate 2: Gemini key)*
  Secrets set (`GEMINI_API_KEY`), model config, `/api/chat` with the intake state machine (NO tools yet), streaming to chat UI, `agent_runs` logging + budget counter.
  *DoD:* I can ping-pong with the agent and get an editable proposal card (writes not wired yet); 429 path degrades to lite model.

- [x] **P4 — Task engine + estimator**
  Tasks CRUD, quick-add with calibrated estimates, timer, completion actuals, `estimation_stats` EWMA update, Accuracy screen. Vitest green for estimator + state machine.
  *DoD:* quick-add→complete-with-actual→Accuracy screen shows updated factor; estimates visibly adapt after ~5 completed tasks.

- [x] **P5 — Google connections** *(Gate 3: Google Cloud + OAuth)*
  OAuth flow (PKCE, encrypted tokens, refresh, `needs_reauth` banner), Tasks/Calendar/Sheets/Docs tools, mappings wizard with preview, executor behind Confirm (proposal → real Google writes + `external_refs`).
  *DoD:* confirmed proposal lands a Google Task + Calendar event + Sheet row; revoke test → `needs_reauth` banner.

- [x] **P6 — Gmail + files + web** *(Gate 4: Gmail app password)*
  IMAP client over `connect()` + `postal-mime`, `/api/gmail/sync`, agent `gmail_summary`; R2 upload + text extraction; webfetch tool. Gmail send = confirm-draft (SMTP or copy-fallback, per 9.5).
  *DoD:* agent answers "what's unread in my Gmail?" correctly; a `.md`/`.csv` upload is retrievable by the agent; a pasted URL is summarized.

- [x] **P7 — Cron intelligence: briefs, wraps, weekly**
  `*/15` cron, tz-aware windows, dedupe, morning brief + evening wrap + weekly pipelines, brief JSON schema, content stored.
  *DoD:* forcing the pipeline produces real briefs/wraps from my actual calendar/tasks; reruns don't duplicate.

- [x] **P8 — Notifications + PWA polish** *(Gate 5: deploy URL + push)*
  VAPID push (empty payload → SW fetch + rich notification), optional ntfy, service worker (precache, offline task queue, brief caching), Lighthouse pass (11.5 budgets), full anti-slop audit pass (unslop >=90), all screens complete with states.
  *DoD:* deployed URL; phone installs PWA; notification arrives at brief time and deep-links to Today.

- [x] **P9 — APK** *(Gate 6: keystore)*
  Bubblewrap per Section 12; assetlinks live; APK sideloaded; push + back-button verified in the TWA; GitHub Action builds APK on tags.
  *DoD:* APK on my phone behaves identically to the PWA and passes the smoke script (Section 13).

- [x] **P10 — CI + hardening + handover** *(Gate 7: GitHub)*
  GitHub Actions: deploy on main, unslop gate, tests; secrets documentation (`docs/secrets.md`: every secret, where it lives, how to rotate); runbook (`docs/runbook.md`: reconnect a Google account, rotate Gmail app password, restore keystore, bump models, free-tier exhaustion playbook). Final full smoke + 7-day burn-in note (watch token refresh + cron budget).
  *DoD:* push to main auto-deploys; all docs exist; smoke script passes end-to-end.

## Global Definition of Done (Section 17)

- [ ] All 10 mission items (Section 0) demonstrably work on my phone (APK) and desktop (PWA).
- [ ] Full smoke script passes end-to-end with real Google data.
- [ ] Estimator demonstrably improves over >=10 completed tasks (Accuracy chart shows trend).
- [ ] `unslop` audit >= 90; cinematic scroll works forward AND backward on Today + Wrapped; reduced-motion respected.
- [ ] Zero paid services; budget counters live; 429 path proven.
- [ ] Adding a second Google account / second sheet / new Gmail takes < 5 minutes with no redeploy.
- [ ] Docs complete (`docs/secrets.md`, `docs/runbook.md`); `TODO.md` fully ticked; `PROGRESS.md` tells the true story.
