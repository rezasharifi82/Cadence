# MEGA PROMPT — Build "Cadence": My Personal AI Life-Planner (PWA + Android APK, $0 stack)

You are my build agent. This document is your complete, non-negotiable spec. Read it top-to-bottom before writing any code. Work through the Journey Path (Section 14) phase by phase, in order. Copy Section 14 into TODO.md and PROGRESS.md in the repo and keep them updated — never skip or reorder phases, never silently drop a requirement.

## 0. MISSION (what I, the user, want — in my words)

I am a student. I want a beautiful, cinematic, fast personal assistant app that I use every day on my phone (Android) and desktop:

- A chat with Gemini (free tier) that works like ping-pong: I say something like "I need to prep for my databases exam", and the agent asks me short clarifying questions one at a time (what exactly, by when, how long will it take, which books...) until it fully understands. Then it proposes a plan (subtasks, durations, deadlines, priority) as cards I can edit, and on my confirmation it writes everything to the right places: Google Tasks, Google Calendar, Google Sheets, and anywhere else I configured.
- A todo list where I can add tasks quickly, mark them done, and time them. The agent ranks tasks and estimates how long each will take.
- A self-improving time estimator: every time I finish a task (or use the timer), the system records actual time vs. estimate and updates a calibration model, so future estimates get better. This is a lightweight online-learning/RL-style loop (Section 8) — real math, stored in the DB, visible in an "Accuracy" screen.
- A morning brief: when I open the app in the morning I get a cinematic, scroll-driven briefing (like a film that plays as I scroll): what's today, what's first, what matters, in order.
- A nightly "Wrapped": a Spotify-Wrapped-style animated recap of what I did today — scenes, stats, streaks, a shareable card.
- Weekly planning: a week plan generated every Sunday evening.
- Connections I can add/remove freely: multiple Google accounts, multiple sheets, calendars, task lists, my Gmail (read + send), local files, and arbitrary websites. None of my sources of truth are fixed — the app must treat connections and sheet-mappings as user-managed data.
- Everything must be $0. Free Gemini API, free Cloudflare Workers plan, free Google APIs. If anything needs payment, STOP and ask me.
- UI style: cinematic and crafted, like https://github.com/Motionsites-AI/cinematic-scroll — NOT generic AI slop, per https://github.com/Vanszs/AntiSlopUI, enforced by the unslop linter (https://github.com/marketplace/actions/unslop-anti-ai-slop-ui-design-craft-linter). You MUST read those three sources (Phase 1) and follow them.
- Deliver both: an installable PWA and an Android APK (Bubblewrap/TWA) built from the same codebase.

## 1. HARD CONSTRAINTS (never violate)

- $0 budget. Only free tiers: Gemini API (AI Studio key), Cloudflare Workers Free, Cloudflare D1/KV/R2 free allowances, Google APIs, GitHub Actions free tier, Bubblewrap. No paid APIs, no SMTP relays with limits, no paid push services.
- My machine: Ubuntu, 12 GB RAM, i3 10th-gen. Efficient builds: Gradle -Xmx2g, no Android emulator (I'll test on my physical phone), Vite production builds only.
- Secrets hygiene: never commit secrets, never echo credentials into logs, never store the Gemini key client-side. All model calls go through my Worker (it holds the key server-side).
- Ask me at the gates. Section 15 lists exact moments where you must stop and ask me for credentials or to perform console clicks. Never invent IDs, keys, spreadsheet IDs or emails.
- Single-user app. This is for me. Simple auth gate (PIN-based, signed session cookie) is enough; do not build multi-tenant accounts.
- Free-tier survival. Design every Gemini call to be batched, cached, deduplicated, and queued. The app must still work gracefully when Gemini returns 429 (retry with backoff, then a "queued" state in UI — never crash, never silently fail).
- Data safety: Google OAuth tokens are encrypted at rest (AES-GCM via WebCrypto, key from a Worker secret). Everything user-visible must have loading, empty, error, and offline states.

## 2. VERIFIED RESEARCH (facts you can rely on — with sources)

These were verified at build time (Dec 2026). Re-verify anything that looks stale before relying on it.

### 2.1 Gemini API (free tier)

- Free API keys come from Google AI Studio (https://aistudio.google.com/apikey). Free tier exists for the Flash family (gemini-2.5-flash, gemini-flash-latest → currently resolves to gemini-3-flash-preview, plus flash-lite variants).
- Exact free RPM/RPD numbers are NOT published in docs — Google shows them only on the logged-in page https://aistudio.google.com/rate-limit. Historically gemini-2.5-flash was ~10 RPM / 250 RPD, and Google has reduced free limits over time (some models as low as ~20 RPD). Consequence: make the model configurable (Settings → model id string) and budget requests (Section 7.5). Default plan: gemini-flash-latest for chat/plan generation, a flash-lite model for cheap background jobs.
- Quotas are per project, reset at midnight Pacific. Support rate limits: on 429, exponential backoff with jitter; on persistent 429, degrade to flash-lite.
- Use plain REST: POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent with header x-goog-api-key. Function calling + JSON structured output (responseJsonSchema/responseSchema) are supported on free tier.
- For "browse websites": prefer a server-side fetch in my Worker (/api/tools/webfetch) + HTML→text extraction; optionally enable Gemini's built-in urlContext tool. Do not rely on paid search APIs.

### 2.2 Cloudflare free tier (my backend)

- Workers Free: 100,000 requests/day, 10 ms CPU per invocation, 128 MB memory, 50 subrequests/request, 6 simultaneous outbound connections, 5 cron triggers/account, 100 Workers, Workers Static Assets: 20,000 files/25 MiB each (this serves my PWA — no separate Pages needed). Source: https://developers.cloudflare.com/workers/platform/limits
- Cron Triggers work on Free. Design uses exactly ONE cron trigger (*/15 * * * *) that checks each user's local time and fires briefs/wraps when due (see Section 10).
- D1 Free: 500 MB/db, 5 GB/account, 10 DBs, 1,000 queries/invocation; daily row read/write limits are enforced since Sept 2026 (https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement) — my data is tiny, but keep queries indexed.
- KV Free: ~100k reads/day but only ~1k writes/day — so KV is ONLY for tokens/session cache; all task/log writes go to D1.
- R2 Free: 10 GB storage, free egress — used for uploaded local files.
- TCP: Workers support outbound TCP via connect() from cloudflare:sockets (https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets) — this is how Gmail IMAP works on the free plan (Section 9.5).

### 2.3 The Google OAuth trap (READ THIS TWICE)

- Apps in OAuth "Testing" status issue refresh tokens that expire after 7 days. Sources: https://www.agent200.com/google-oauth-refresh-token-7-days , https://www.unipile.com/google-oauth-refresh-token
- Publishing the app to "In production" (unverified) removes the 7-day expiry. Unverified apps using sensitive scopes (Calendar calendar.events, Tasks tasks, Sheets spreadsheets, Docs documents.readonly, drive.file) still work — users just see the "Google hasn't verified this app" warning screen once, and there's a 100-user cap (irrelevant — it's me).
- Reading Gmail via OAuth (gmail.readonly) is a RESTRICTED scope → full Google verification + paid third-party security assessment. We will NOT use Gmail OAuth scopes at all. Gmail is integrated via IMAP + App Password instead (Section 9.5). gmail.send is sensitive-only, but we still prefer SMTP-with-app-password over it for symmetry.
- Apps must always handle revoked/expired tokens gracefully: mark the connection needs_reauth and show a reconnect banner. Sources: https://www.agent200.com/google-oauth-refresh-token-7-days , https://community.n8n.io/t/the-7-day-gmail-oauth-expiry-that-quietly-kills-client-automations/334322

### 2.4 PWA → APK

- Bubblewrap CLI wraps the deployed PWA as a Trusted Web Activity (TWA) APK — no native code, updates come from the web app itself. Needs JDK 17; bubblewrap auto-installs the Android SDK bits on first run. Steps in Section 12. Sources: https://developers.google.com/codelabs/pwa-in-play , https://freewebtoapp.com/guide-pwa-to-apk-bubblewrap-step-by-step , https://www.freecodecamp.org/news/how-to-convert-your-website-into-an-android-app-using-bubblewrap
- Requires: HTTPS deployment URL, manifest with 192+512 (+maskable) icons, and /.well-known/assetlinks.json served by my Worker with the signing cert fingerprint.
- Play Store publishing is optional and costs $25 once — skip it; sideload the APK.

### 2.5 UI style sources (you will fetch and read these in Phase 1)

- cinematic-scroll (MIT): "scrolling is the play button" — pages are films scrubbed by scroll, playing forward AND in reverse. Distributed as an agent skill; read its SKILL.md and the reference design prompts.
- AntiSlopUI (MIT, npx skills add Vanszs/AntiSlopUI): 12 hard gates, ban filter, 132-row tell catalogue; "Any P0 tell blocks delivery, as does 3+ P0/HIGH tells"; the logo-swap test: "If you could swap the logo with a competitor and nobody would notice — it's slop."
- unslop linter (npx -y unslop-mcp audit . --fail-under 90): 72 rules across color/contrast, typography, layout, surfaces, copy, interaction/motion, tokens; CI gate in Section 13. Source: https://github.com/marketplace/actions/unslop-anti-ai-slop-ui-design-craft-linter

## 3. ARCHITECTURE

```text
┌─────────────────────────────┐        ┌──────────────────────────────────────┐
│  PWA (phone/desktop)        │        │  Cloudflare Worker (free)            │
│  Vite + React + TS          │ HTTPS  │  ─ Static assets (the PWA itself)    │
│  - Today (cinematic brief)  │──────▶ │  - /api/* (Hono router)              │
│  - Chat (ping-pong agent)   │        │  - Gemini proxy (key in secret)      │
│  - Tasks + timer            │        │  - Google OAuth flows + token vault  │
│  - Week plan                │        │  - Cron */15: briefs, wraps, weekly  │
│  - Night Wrapped            │        │  - IMAP Gmail client (connect())     │
│  - Settings/Connections     │        │  - Web Push (VAPID) + ntfy fallback  │
│  Service Worker: offline,   │        │  Bindings: D1 (data) KV (tokens)     │
│  push, background sync      │        │            R2 (files)                │
└─────────────────────────────┘        └───┬──────────────┬───────────────┬───┘
        │  installs as APK via             │              │               │
        │  Bubblewrap TWA                  ▼              ▼               ▼
        │                          Google Calendar   Google Sheets   Google Tasks
        │                          (OAuth) Docs     (OAuth)         (OAuth)
        │                          Gmail (IMAP+app password, no OAuth)
        │                          Arbitrary websites (server fetch)
        ▼
   Web Push (VAPID) wakes the app: "Morning brief ready" / "Wrapped is ready"
```

Key decisions (do not change without asking me):

- One Cloudflare Worker serves static PWA + API + cron. One deploy, one domain.
- All Gemini traffic proxied through the Worker. Client never sees the key.
- D1 is the source of truth for app data; KV holds only encrypted OAuth tokens + session cache.
- Gmail = IMAP + App Password (never gmail.readonly OAuth — Section 2.3).
- One cron trigger every 15 minutes; per-user local-time logic decides what runs.
- Notifications = Web Push with empty payload ("tick") → Service Worker fetches the fresh brief and shows a rich local notification. Empty-payload push avoids payload-encryption bugs. Optional secondary channel: ntfy.sh topic (free).
- The estimation calibration lives in D1 and is applied by the agent before proposing estimates (Section 8).

## 4. TECH STACK (exact)

| Layer | Choice | Notes |
| --- | --- | --- |
| Frontend | Vite + React 18/19 + TypeScript | strict TS, no any sprawl |
| Styling | Tailwind CSS v4 + CSS custom-property design tokens | tokens first (Section 11.3) |
| Motion | GSAP + ScrollTrigger (free license) for pinned scroll scenes; View Transitions API for page changes | progressive enhancement; honor prefers-reduced-motion |
| PWA | hand-rolled service worker (precache app shell, offline queue) + vite-plugin-pwa if it fits | must pass Lighthouse PWA installable |
| Backend | Cloudflare Workers + Hono (TS) | single worker/index.ts entry |
| DB | Cloudflare D1 (SQLite) | schema in Section 5 |
| KV | Cloudflare KV | encrypted tokens, session cache |
| Files | Cloudflare R2 | uploaded local files |
| Gemini | REST generateContent via Worker proxy | function calling; models configurable |
| Gmail | postal-mime + cloudflare:sockets connect() IMAP client | Section 9.5 |
| Push | VAPID Web Push (empty payload) + optional ntfy.sh | Section 10 |
| APK | @bubblewrap/cli TWA | Section 12 |
| CI | GitHub Actions: build + wrangler deploy + unslop audit + (optional) Lighthouse CI | Section 13 |
| Tests | Vitest (estimator + intake state machine + token crypto) | Section 13 |

## 5. DATA MODEL (D1 SQLite — write as migrations/0001_init.sql)

```sql
-- Account owner (single user; email used only as identity label)
CREATE TABLE settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
); -- model_primary, model_lite, tz, brief_time, wrap_time, weekly_day, budget_rpd, ntfy_topic, ...

CREATE TABLE connections (           -- every external account, add/remove freely
  id TEXT PRIMARY KEY,               -- uuid
  kind TEXT NOT NULL,                -- 'google_oauth' | 'gmail_imap' | 'ntfy'
  label TEXT NOT NULL,               -- user-chosen name
  account_email TEXT,                -- which Google account it belongs to
  scopes TEXT,                       -- JSON array for oauth kind
  status TEXT NOT NULL DEFAULT 'active',  -- active | needs_reauth | error
  encrypted_blob TEXT,               -- AES-GCM(tokens) for oauth; AES-GCM({host,port,user,app_password}) for imap
  meta TEXT,                         -- JSON
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE mappings (             -- WHICH sheet/list/calendar serves WHICH purpose
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id),
  kind TEXT NOT NULL,               -- 'sheet' | 'tasklist' | 'calendar' | 'docs'
  external_id TEXT NOT NULL,        -- spreadsheetId / tasklistId / calendarId / docId
  display_name TEXT NOT NULL,
  purpose TEXT NOT NULL,            -- 'tasks' | 'habits' | 'grades' | 'log' | 'reference' | ...
  column_map TEXT,                  -- for sheets: {"title":"A","due":"B","status":"C",...}
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  notes TEXT,
  category TEXT,                    -- e.g. study | admin | personal | workout (agent assigns, user can edit)
  complexity INTEGER,               -- 1..5 (agent proposes, user can edit)
  status TEXT NOT NULL DEFAULT 'open',   -- open | in_progress | done | dropped
  priority INTEGER,                 -- 1..5 (agent ranks)
  est_raw_min INTEGER,              -- agent's raw estimate
  est_cal_min INTEGER,              -- calibrated estimate (Section 8)
  due_at TEXT,                      -- ISO
  scheduled_at TEXT,                -- when the planner pinned it in the day
  external_refs TEXT,               -- JSON: [{kind:'gtask',conn,list,id},{kind:'event',...},{kind:'sheet_row',...}]
  created_via TEXT,                 -- chat | quickadd | import | brief
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX idx_tasks_status_due ON tasks(status, due_at);

CREATE TABLE time_entries (         -- the actuals that teach the estimator
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,                    -- NULL while timer runs
  minutes INTEGER                   -- filled on stop (rounded)
);

CREATE TABLE estimation_stats (     -- Section 8 calibration table
  scope TEXT PRIMARY KEY,           -- 'category:study:z3' etc.  (category x complexity-bucket)
  n INTEGER NOT NULL DEFAULT 0,
  mu_log_ratio REAL NOT NULL DEFAULT 0,   -- EWMA of ln(actual/est_raw)
  var_log_ratio REAL NOT NULL DEFAULT 0.25,
  updated_at TEXT
);

CREATE TABLE briefs (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,               -- user-local date YYYY-MM-DD
  type TEXT NOT NULL,               -- morning | evening | weekly
  content TEXT NOT NULL,            -- JSON: scenes, headline, sections (schema Section 11.5)
  generated_at TEXT,
  pushed_at TEXT,
  read_at TEXT,
  UNIQUE(date, type)
);

CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  role TEXT NOT NULL,               -- user | agent | tool | system
  content TEXT NOT NULL,            -- JSON for structured agent turns (proposal cards, question)
  created_at TEXT NOT NULL
);
CREATE INDEX idx_chat_thread ON chat_messages(thread_id, created_at);

CREATE TABLE agent_runs (           -- observability + Gemini budget tracking
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,            -- chat | brief | wrap | estimate | weekly
  model TEXT NOT NULL,
  input_tokens INTEGER, output_tokens INTEGER,
  ok INTEGER, latency_ms INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE push_subs (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

## 6. BACKEND API (/api/*, Hono)

All routes return `{ok:true,data}` or `{ok:false,error}`. Session = signed HttpOnly cookie; PIN login sets it; GET /api/me verifies.

| Route | Purpose |
| --- | --- |
| POST /api/auth/login · POST /api/auth/logout | PIN gate → signed session |
| GET/PUT /api/settings | settings CRUD |
| GET /api/connections · POST /api/connections · PATCH /api/connections/:id · DELETE ... | connection registry |
| GET /api/connections/:id/oauth/start · GET /api/connections/oauth/callback | Google OAuth flow (PKCE; state in KV) |
| GET/POST/PATCH/DELETE /api/mappings... | sheet/list/calendar mappings CRUD |
| POST /api/mappings/:id/preview | read first 5 rows of a sheet to help build column_map |
| GET /api/tasks?from=&to=&status= · POST /api/tasks · PATCH /api/tasks/:id | task CRUD (POST may create linked Google Task/event per targets) |
| POST /api/tasks/:id/timer/start · /timer/stop | time tracking |
| GET /api/today | composed today payload: brief + tasks + schedule |
| GET /api/briefs/:date · POST /api/briefs/generate?type=morning\|evening\|weekly | briefs |
| POST /api/chat | one agent turn (SSE stream); body: thread + message; runs intake state machine (Section 7.2) |
| POST /api/chat/proposal/confirm | execute confirmed plan writes |
| POST /api/tools/webfetch | server-side fetch URL → text (for agent + user paste-a-link) |
| POST /api/files (multipart → R2) · GET /api/files · GET /api/files/:id | local file uploads (text-ish first: md/csv/txt/json; PDF via client-side pdf.js text extraction before upload) |
| POST /api/gmail/sync | IMAP fetch unseen/recent → parsed summaries |
| GET /api/accuracy | estimator stats: per-scope n, mu, current factors, MAE trend |
| POST /api/push/subscribe · GET /.well-known/assetlinks.json · GET /manifest.webmanifest | push + TWA support |
| Cron handler (in worker/index.ts scheduled) | Section 10 |

Worker internal rules: every external call has try/catch → structured error; every Gemini call logs an agent_runs row; a day-budget counter (settings budget_rpd, default 60) is checked before calls; KV writes minimized (tokens only).

## 7. THE GEMINI AGENT (the heart)

### 7.1 Models

- `settings.model_primary` = `gemini-flash-latest` (chat, briefs, wraps).
- `settings.model_lite` = a flash-lite id (cheap background: quick-add estimates, sheet column mapping suggestions, small summaries).
- Configurable in Settings; both validated with a one-shot test call when saved.

### 7.2 Ping-pong intake state machine (chat)

A turn is one Gemini call with function declarations + structured output. The model returns JSON:

```json
{ "kind": "question" | "proposal" | "ack" | "smalltalk",
  "text": "…",
  "question": { "topic": "deadline|scope|effort|priority|destination|context", "hint": "…" },
  "proposal": {
    "title": "Prep for DB exam",
    "subtasks": [ { "title":"Rewrite ch.4 notes", "est_raw_min":45, "category":"study", "complexity":3,
                    "due":"2027-01-03T18:00", "targets":["tasks","calendar"] } ],
    "calendar_blocks": [ { "title":"Study: DB ch.4", "start":"…", "end":"…" } ],
    "sheet_writes": [ { "mapping_id":"…", "row":{ "title":"…", "due":"…", "status":"todo" } } ],
    "questions_remaining": 0 } }
```

Rules for the agent's system prompt (write this verbatim into the Worker as the intake system prompt, then tune):

- You are Cadence, a calm, precise planner. You help the user turn fuzzy intentions into concrete, scheduled work.
- Ask ONE question per turn. Never more. Maximum 5 questions total before you MUST produce a proposal with your best assumptions explicitly listed.
- You must know before proposing: (a) concrete outcome, (b) deadline or none, (c) rough effort per subtask, (d) where it should be recorded (tasks/calendar/sheet — default: tasks + calendar blocks for anything >30 min).
- Use get_context (tools below) to check today's schedule, open tasks, and calibration factors BEFORE estimating. Never guess durations blind — always apply the calibration factors (Section 8) and say the adjusted estimate in plain words ("~45–60 min").
- Proposals are editable cards; after the user confirms via the Confirm button, the backend executes writes (Section 7.4) and you give a short recap with links (Google Tasks link, Calendar event link).
- Tone: short sentences, concrete numbers, no hype words, no emoji spam, no exclamation marks. You are a film narrator, not a marketer.

### 7.3 Function/tool declarations (implemented server-side; Gemini only calls them by name)

- `get_context()` → today brief summary, open tasks (top 10), this-week calendar events, calibration factors.
- `list_mappings()` → available sheets/lists/calendars (so the agent proposes writes to REAL destinations, and if a destination is missing it says "you haven't connected a sheet for X — add one in Settings").
- `draft_write(kind, payload)` → queues the write inside the proposal (dry-run; nothing writes until confirm).
- `web_search_read(url)` → server-side fetch → text excerpt.
- `gmail_summary(query)` → IMAP: recent/unread senders + subjects + snippets (read-only).
- `memory_write(note)` → settings-scoped memory blob ("user prefers mornings for study").

### 7.4 Execution (on confirm)

One transactional-ish executor: for each queued write → Google Tasks API insert, Calendar events insert, Sheets values.append using the mapping's column_map → store resulting ids in tasks.external_refs → failures are reported per-item ("Calendar failed: token expired → reconnect") without blocking the rest.

### 7.5 Gemini budget & resilience (mandatory)

- agent_runs counter per day; refuse new generation when budget_rpd hit → UI says "daily AI budget reached, briefs still queued for tomorrow".
- 429 handling: 2 retries with exponential backoff + jitter, then auto-downgrade model_primary→model_lite for that call, then queue-and-notify.
- Cache: context snapshot cached in KV per 15-min window (reads, not writes, stay in KV).
- Batch: morning brief = 1 context call + 1 composition call. Evening wrap = 1 aggregation call + 1 narrative call. Never loop-call per task.

### 7.6 Quick add (Tasks screen)

Text box → one model_lite call → returns {title, category, complexity, est_raw_min, est_cal_min, due_guess} → confirm card → task row. If est_raw_min ≥ 30 → also propose a calendar block.

## 8. TIME-ESTIMATION ENGINE ("RL-lite", the self-improving loop)

This is the online-learning mechanism the user asked for. Implement exactly:

- Feature space (v1): scope key = `category:{category}:z{bucket}` where bucket(1–2)→2, 3→3, 4–5→4. Plus a global fallback scope `category:*:z*`.
- Prediction: for a new task with raw estimate E (from Gemini) in scope s:
  `E_cal = E × exp(μ_s)` where μ_s is the EWMA of log error for that scope.
  If `n_s < 3`, use the global scope's μ_g (or 0 if that too is cold) and widen the shown band: `E_cal·e^{-σ} … E_cal·e^{σ}` with `σ = sqrt(var)`.
- Update (the reward loop): when a task is completed with actual minutes A (from timer, or user-entered — always ask "how long did it actually take?" if no timer was used):
  - `x = ln(A / E_raw)`
  - `μ' = (1−α)·μ + α·x` with `α = 0.35`
  - `var' = (1−α)·var + α·(x−μ')²`
  - `n += 1`
  Persist to `estimation_stats`. Reward framing for the Accuracy screen: `reward = −|x|` per task; show rolling MAE (`e^{|x|}` as "typical error factor") and a 14-point trend chart. Goal state: `e^{|x|} → 1.2` or better.
- Where it plugs in: the intake agent's system prompt receives current calibration factors (e.g. "study/z3 runs ×1.4 over estimate") and MUST apply them; quick-add applies them server-side automatically; the Accuracy screen makes the loop visible ("your estimates for study tasks run 40% over — corrected now").
- v2 (optional, only after everything else works): add features (day-of-week, hour, description length, subtask count) into a small linear model trained by SGD on x, still in log space. Do NOT reach for neural nets — a table is more explainable and fits the free tier.

This is genuinely an online RL-style loop: signal x is the reward, the policy is the estimate, and the EWMA/SGD is the update rule. Keep it that simple unless the user asks for more.

## 9. GOOGLE INTEGRATIONS

### 9.1 OAuth app setup (gate → I do the console clicks, you give exact instructions)

- Google Cloud project → enable APIs: Tasks API, Calendar API, Sheets API, Docs API.
- OAuth consent: External → add me as test user → publish In production (unverified) before daily-driver use (Section 2.3).
- OAuth client (Web): redirect URI = `https://<worker-domain>/api/connections/oauth/callback`.
- Scopes requested (ALL sensitive-only, NO gmail.* scopes):
  `openid email profile https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/documents.readonly https://www.googleapis.com/auth/drive.file`
- Use PKCE; store refresh+access tokens AES-GCM-encrypted in the connection row; refresh on 401/invalid_grace → on invalid_grant set needs_reauth.

### 9.2 Google Tasks

tasklists.list → user picks which lists become mappings (purpose per list). Insert/update/complete tasks via tasks.insert/patch. Every app task that maps to a Google Task stores its id in external_refs.

### 9.3 Google Calendar

events.list (timeMin/timeMax, singleEvents) for context; events.insert for study blocks with reminders default. Multiple calendars supported via mappings.

### 9.4 Google Sheets

spreadsheets.get + values.get to read; values.append with valueInputOption=USER_ENTERED to write. The mapping wizard (Settings → Mappings → "Connect a sheet"): paste spreadsheet ID or URL → I pick tab + purpose → preview shows first 5 rows → I assign columns (title/due/status/notes...) → column_map saved. The agent uses only mapped sheets; unmapped purposes prompt me to connect one.

### 9.5 Gmail (IMAP + App Password — NOT OAuth)

- I enable 2FA and create an App Password (Google Account → Security → App passwords). You build `POST /api/connections {kind:'gmail_imap'}` storing `{host:'imap.gmail.com', port:993, user, app_password}` encrypted.
- Worker IMAP client via connect() (TLS): LOGIN → SELECT INBOX → SEARCH UNSEEN SINCE <date> (or RECENT) → FETCH envelopes + first part bodies → parse with postal-mime → summaries for the agent (sender, subject, date, snippet, and for text bodies ≤8KB the plain text). Keep per-invocation work small (≤30 messages, ≤2 subrequest-heavy batches — respect the 50-subrequest limit and 10ms CPU; network wait doesn't count toward CPU).
- Sending: SMTP port 465 with the same app password via connect() — implemented as a deliberate "compose & confirm" tool only (the agent drafts; I confirm; the Worker sends). If SMTP proves unreliable on Workers, degrade gracefully to "draft ready — copy this into Gmail" and tell me.
- Keep gmail_search read-limited; never auto-delete/label anything.

### 9.6 Websites & files

- Websites: `/api/tools/webfetch` — fetch, strip scripts/styles, extract readable text (limit 20KB), optional Gemini urlContext as backup.
- Files: upload via PWA (Android Chrome file input; desktop File System Access API where available) → R2. Text extraction client-side (pdf.js for PDFs) → store extracted text in R2 metadata; agent gets excerpts on demand. 10 GB cap — show usage in Settings.

### 9.7 Multi-account reality check

Everything above is keyed by connections.id and mappings.connection_id — adding a second Google account or second Gmail is just a new connection row + OAuth/app-password flow + mappings. The agent's list_mappings() sees all of them. The user must never need a redeploy to add a source.

## 10. SCHEDULED INTELLIGENCE (one cron, `*/15 * * * *`)

Scheduled handler logic (all times in user's stored tz):

- Load settings: brief_time (default 07:30), wrap_time (21:30), weekly_day (Sun at wrap_time).
- If local time ∈ [X, X+15min) and no brief row exists for today's date+type → run pipeline:
  - Morning brief: gather today's calendar events, open tasks (ranked), Gmail unseen (subjects only), sheet deltas (if a log-purpose sheet exists: yesterday's rows) → 1 Gemini call → brief JSON (Section 11.4) → insert briefs → web-push tick + optional ntfy.
  - Evening wrap: gather completed tasks, actual-vs-estimate pairs (update estimator first!), calendar events attended, streaks → 1 aggregation + 1 narrative call → wrap JSON → push.
  - Weekly (Sunday): 7-day horizon plan → briefs(type='weekly') → push.
- Budget guard: briefs/wraps cost ≤4 Gemini calls/day total; skip gracefully if budget exhausted (mark briefs.content.skipped=true and push "brief postponed to tomorrow").
- Dedupe strictly on (date,type) unique constraint — cron may fire again but must never duplicate.

## 11. UI / UX SPEC — cinematic, crafted, anti-slop

### 11.1 Read the sources first (Phase 1 gate)

Before ANY UI code: fetch and read SKILL.md from https://github.com/Motionsites-AI/cinematic-scroll and install AntiSlopUI (`npx skills add Vanszs/AntiSlopUI`) and read its SKILL.md. Follow their gates. Run `npx -y unslop-mcp audit . --fail-under 90` in CI.

### 11.2 Design language (start here; refine via AntiSlopUI's design-system generator)

- Concept: "the day is a film". Morning = Act I (what will happen), Night = Act III (what happened). Scrolling scrubs the film forward and backward.
- Dark, cinematic base: near-black paper `#0B0B0D`, elevated surface `#131316`, hairline borders `rgba(255,255,255,.08)`.
- ONE accent: warm signal amber `#E8B14E` (used sparingly: today's now-block, CTA, streak flame). Secondary neutral: warm paper text `#ECE7DA`. No purple, no indigo, no gradient banners, no glassmorphism, no glow blobs, no neon.
- Type pairing: distinctive display serif (e.g. Fraunces) for scene headlines + a grotesk (e.g. Spline Sans or Geist) for UI/body, self-hosted variable fonts, `font-display: swap`. Body measure 60–75ch. `tabular-nums` on ALL times/durations.
- Motion tokens: micro 160ms / scene 400ms / cinematic 700ms; easing `cubic-bezier(.22,.8,.24,1)`; pinned GSAP scenes scrub with scroll, reversible; every animated path has a `prefers-reduced-motion` static equivalent.
- Copy: dry, concrete, second-person, no hype ("Three blocks before noon. Two slip risk.") — never "Supercharge", never "Unleash", no emoji spam, no triple-exclamation.
- Craft gates: focus rings on everything interactive, ≥44px touch targets, keyboard-complete on desktop, real empty/error/offline states everywhere, WCAG AA+ contrast on both themes' text.

### 11.3 Screens

- **Today (default, morning):** full-viewport cinematic scroll. Scene 1: date + one-line headline ("2 deadlines, 3 blocks, 1 slip risk"). Scene 2: the day as a vertical timeline film (pinned; blocks slide in with scroll). Scene 3: "First move" — the single highest-priority task with its calibrated estimate and a Start button. Scene 4: risk/watch-outs (overdue, conflicts). Ends pinned to a compact task list (regular UI takes over below the film).
- **Chat:** thread UI; agent questions render as tappable hint-chips + free text; proposal renders as editable cards (title, subtasks with estimates, destinations as chips: Tasks/Calendar/Sheet) with Confirm / Edit / Cancel. Streaming responses (SSE) with a subtle scrubbing indicator. Offline → queued.
- **Tasks:** quick-add bar on top, list grouped Today/Next/Done, swipe-complete, tap → detail (timer start/stop, notes, category, complexity, estimate vs actual). Completing a task without a timer prompts "How long did it actually take?" with sensible default chips (15/30/45/60/custom) — this feeds the estimator (Section 8).
- **Week:** 7-column day plan from the weekly brief + calendar overlay; drag-free (tap to reschedule) — keep interactions simple and robust.
- **Wrapped (night):** the flagship animation — Spotify-Wrapped-style full-screen scenes, scrubbed by scroll AND playable as an auto-advancing "film": Scene A title card, Scene B "you finished N things" counter rolling up, Scene C focus minutes as a growing bar-film, Scene D accuracy stat ("your estimates improved to ±18%"), Scene E streak, Scene F share card (canvas-rendered PNG download) — plus past wraps browsable (stored in briefs).
- **Accuracy:** calibration table + trend chart + plain-language insight.
- **Settings:** Connections (add/remove Google accounts, Gmail app-password, ntfy topic, test buttons), Mappings wizard, Schedule (brief/wrap times, tz), Gemini (models, daily budget), Files (R2 usage), Danger zone.

### 11.4 Brief content schema (`briefs.content` JSON)

```json
{ "headline":"…", "scenes":[ {"id":"s1","type":"hero|timeline|task|risk|stat","data":{…}} ],
  "first_move_task_id":"…", "generated_model":"…", "skipped":false }
```

The Wrapped renderer is data-driven from this — generation and rendering stay decoupled.

### 11.5 Performance budgets (the apps MUST be efficient)

- Initial JS ≤ 250 KB gz; Wrapped scene engine + GSAP code-split (loaded only on demand).
- Lighthouse mobile: Performance ≥ 90, Accessibility ≥ 95, PWA installable. TTFB < 400ms on the Worker.
- Images: only icons/fonts in the shell; wrapped scenes are code+canvas, not video.
- Offline: app shell + today's brief cached; task toggles queue offline and sync on reconnect (background sync).

## 12. PWA → APK (Bubblewrap TWA)

Do this ONLY after the Worker is deployed on its final HTTPS URL (Phase 8 gate):

- Install JDK 17 (`sudo apt install -y openjdk-17-jdk`), set JAVA_HOME; `npm i -g @bubblewrap/cli`.
- `bubblewrap init --manifest=https://<domain>/manifest.webmanifest` — answer prompts (package id `com.<myname>.cadence`, signing key created at first build — back up the keystore, ask me where to store it).
- `bubblewrap build` → `app-release-signed.apk` (+ `.aab`).
- Generate `assetlinks.json` from the signing key (`bubblewrap fingerprint list …`) → serve at `https://<domain>/.well-known/assetlinks.json` from the Worker (add route; it must return `application/json`).
- Install APK on my phone (sideload: allow unknown apps). Verify: opens standalone, no browser bar, push works, back button behaves, deep link from notification lands on Today.
- Commit a GitHub Actions job `build-apk.yml` that rebuilds the APK on tag push (keystore stored as GH secret, base64).
- Play Store: SKIP unless I ask.

## 13. QUALITY GATES (CI, tests)

- `npm run build` green; `tsc --noEmit` green; Vitest covering: estimator math (Table 8.2 cases incl. cold-start, EWMA update, band widening), intake state machine transitions (question cap = 5), token encryption round-trip, cron dedupe (same date+type fires once).
- `npx -y unslop-mcp audit . --fail-under 90` in CI — a P0 tell blocks merge; fix or justify to me.
- Lighthouse CI (optional but preferred) on preview deploy: budgets from 11.5.
- Manual smoke script (`scripts/smoke.md` checklist): login → connect Google → connect Gmail → quick add → chat proposal → confirm → verify the task EXISTS in Google Tasks + Calendar + Sheet → complete it with actual time → check Accuracy updated → generate morning brief + wrap → push notification arrives → install PWA on desktop + APK on phone.

## 14. JOURNEY PATH — phases, in strict order (copy into TODO.md)

Rules: tick only when the phase's DoD is fully true. After each phase: commit (message: `phase(N): <what>`), update `PROGRESS.md` (what was built, what's open, decisions made), and re-read this file's next phase. If a phase is blocked, write the blocker in `PROGRESS.md` and ask me — never silently skip.

- **P0 — Boot** ☐
  Create repo `cadence/`; write `AGENTS.md` (1-page: mission + hard constraints + pointer to this file), `TODO.md` (this section), `PROGRESS.md`. Node ≥22, wrangler installed (`npm i -g wrangler`).
  DoD: repo exists, files written, `wrangler --version` works.

- **P1 — Read the style + research sources** ☐
  Clone/fetch and actually read: cinematic-scroll SKILL.md, AntiSlopUI SKILL.md (`npx skills add Vanszs/AntiSlopUI`), unslop docs. Re-check Gemini rate-limit page and Cloudflare limits (Section 2). Write a 1-page `docs/design-notes.md` distilling rules you'll enforce.
  DoD: `design-notes.md` exists and cites concrete rules from all three sources.

- **P2 — Cloudflare skeleton** ☐ (Gate 1: Cloudflare)
  Worker + Hono, static assets placeholder PWA, D1 created + migrations applied, KV + R2 bound, `wrangler dev` runs, PIN auth + session works.
  DoD: local dev serves app shell; `/api/me` returns user after PIN login; D1 tables exist.

- **P3 — Gemini proxy + chat core** ☐ (Gate 2: Gemini key)
  Secrets set (`GEMINI_API_KEY`), model config, `/api/chat` with the intake state machine (NO tools yet), streaming to chat UI, `agent_runs` logging + budget counter.
  DoD: I can ping-pong with the agent and get an editable proposal card (writes not wired yet); 429 path degrades to lite model.

- **P4 — Task engine + estimator** ☐
  Tasks CRUD, quick-add with calibrated estimates, timer, completion actuals, `estimation_stats` EWMA update, Accuracy screen. Vitest green for estimator + state machine.
  DoD: quick-add→complete-with-actual→Accuracy screen shows updated factor; estimates visibly adapt after ~5 completed tasks.

- **P5 — Google connections** ☐ (Gate 3: Google Cloud + OAuth)
  OAuth flow (PKCE, encrypted tokens, refresh, `needs_reauth` banner), Tasks/Calendar/Sheets/Docs tools, mappings wizard with preview, executor behind Confirm (proposal → real Google writes + `external_refs`).
  DoD: confirmed proposal lands a Google Task + Calendar event + Sheet row; revoke test → `needs_reauth` banner.

- **P6 — Gmail + files + web** ☐ (Gate 4: Gmail app password)
  IMAP client over `connect()` + `postal-mime`, `/api/gmail/sync`, agent `gmail_summary`; R2 upload + text extraction; webfetch tool. Gmail send = confirm-draft (SMTP or copy-fallback, per 9.5).
  DoD: agent answers "what's unread in my Gmail?" correctly; a `.md`/`.csv` upload is retrievable by the agent; a pasted URL is summarized.

- **P7 — Cron intelligence: briefs, wraps, weekly** ☐
  `*/15` cron, tz-aware windows, dedupe, morning brief + evening wrap + weekly pipelines, brief JSON schema, content stored.
  DoD: forcing the pipeline produces real briefs/wraps from my actual calendar/tasks; reruns don't duplicate.

- **P8 — Notifications + PWA polish** ☐ (Gate 5: deploy URL + push)
  VAPID push (empty payload → SW fetch + rich notification), optional ntfy, service worker (precache, offline task queue, brief caching), Lighthouse pass (11.5 budgets), full anti-slop audit pass (unslop ≥90), all screens complete with states.
  DoD: deployed URL; phone installs PWA; notification arrives at brief time and deep-links to Today.

- **P9 — APK** ☐ (Gate 6: keystore)
  Bubblewrap per Section 12; assetlinks live; APK sideloaded; push + back-button verified in the TWA; GitHub Action builds APK on tags.
  DoD: APK on my phone behaves identically to the PWA and passes the smoke script (Section 13).

- **P10 — CI + hardening + handover** ☐ (Gate 7: GitHub)
  GitHub Actions: deploy on main, unslop gate, tests; secrets documentation (`docs/secrets.md`: every secret, where it lives, how to rotate); runbook (`docs/runbook.md`: reconnect a Google account, rotate Gmail app password, restore keystore, bump models, free-tier exhaustion playbook). Final full smoke + 7-day burn-in note (watch token refresh + cron budget).
  DoD: push to main auto-deploys; all docs exist; smoke script passes end-to-end.

## 15. CREDENTIAL GATES (ask me exactly this, never assume)

- **Gate 1 (Cloudflare):** "Run `wrangler login`, then give me the account confirm. I'll create D1/KV/R2 and set `SESSION_SECRET`, `TOKEN_ENC_KEY` (I generate them with openssl and do NOT print them)."
- **Gate 2 (Gemini):** "Go to https://aistudio.google.com/apikey → create key → paste it ONLY into `wrangler secret put GEMINI_API_KEY` when I ask. Also open https://aistudio.google.com/rate-limit and tell me the free RPD number you see so I set `budget_rpd` correctly."
- **Gate 3 (Google):** I create the Cloud project + OAuth client per 9.1 and paste Client ID/Secret; we set them as Worker secrets; we do the first OAuth connect together.
- **Gate 4 (Gmail):** I enable 2FA, create an App Password, and enter it in Settings → Connections (goes encrypted into the DB; never into chat/logs).
- **Gate 5 (Deploy/push):** confirm final domain (`workers.dev` or my domain), generate VAPID keys, subscribe a device, send a test push.
- **Gate 6 (Keystore):** Bubblewrap creates the signing key; I choose where to back it up (password manager); fingerprint goes into assetlinks.
- **Gate 7 (GitHub):** repo + Actions secrets `CLOUDFLARE_API_TOKEN` (scoped: Workers/KV/D1/R2 edit) + `CLOUDFLARE_ACCOUNT_ID`.

At every gate: give me numbered click-by-click instructions, wait, verify with a test call, then proceed.

## 16. TARGET FILE TREE (orientation, not a cage)

```text
cadence/
  worker/            index.ts (entry+cron)  routes/*  gemini/*  google/*  imap/*  push/*  lib/*
  migrations/        0001_init.sql
  src/               (PWA) screens/Today Chat Tasks Week Wrapped Accuracy Settings
                     components/  motion/(scene engine)  sw/  lib/(api client, offline queue)
  design/            tokens.css  design-notes.md
  scripts/           smoke.md  force-brief.ts  force-wrap.ts
  .github/workflows/ deploy.yml  apk.yml
  AGENTS.md  TODO.md  PROGRESS.md  docs/(secrets.md runbook.md)
```

## 17. GLOBAL DEFINITION OF DONE

- ☐ All 10 mission items (Section 0) demonstrably work on my phone (APK) and desktop (PWA).
- ☐ Full smoke script passes end-to-end with real Google data.
- ☐ Estimator demonstrably improves over ≥10 completed tasks (Accuracy chart shows trend).
- ☐ unslop audit ≥ 90; cinematic scroll works forward AND backward on Today + Wrapped; reduced-motion respected.
- ☐ Zero paid services; budget counters live; 429 path proven.
- ☐ Adding a second Google account / second sheet / new Gmail takes me < 5 minutes with no redeploy.
- ☐ Docs complete (secrets, runbook); TODO.md fully ticked; PROGRESS.md tells the true story.

## 18. FAILURE MODES & FALLBACKS (build these in from the start)

| Failure | Behavior |
| --- | --- |
| Gemini 429/exhausted RPD | backoff → lite model → queue + honest UI message; briefs postponed, never lost |
| Google token revoked/expired | `needs_reauth` banner + reconnect button; writes to that destination skipped and reported per-item |
| Gmail IMAP flaky on Workers | retry once; degrade to subjects-only; SMTP send → "copy draft" fallback |
| Worker CPU spike (10 ms) | keep heavy parsing minimal; stream JSON; cache context; never parse whole mailboxes |
| Offline phone | offline queue for task toggles + quick-add; sync on reconnect; brief cached from last fetch |
| Cron missed window | next 15-min tick retries; `(date,type)` dedupe prevents doubles |
| Estimator cold start | global fallback factor + wide confidence band until n≥3 |

## 19. SOURCES (verified Dec 2026)

- Gemini rate limits/pricing: https://aistudio.google.com/docs/rate-limits · https://aistudio.google.com/docs/pricing · https://aistudio.google.com/rate-limit (logged-in) · https://www.developersdigest.tech/rate-limits/google
- Cloudflare: https://developers.cloudflare.com/workers/platform/limits · https://developers.cloudflare.com/d1/platform/limits · https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement · https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets · https://runhooks.app/blog/cloudflare-workers-cron-triggers-limits
- OAuth trap: https://www.agent200.com/google-oauth-refresh-token-7-days · https://www.unipile.com/google-oauth-refresh-token · https://community.n8n.io/t/the-7-day-gmail-oauth-expiry-that-quietly-kills-client-automations/334322
- TWA: https://developers.google.com/codelabs/pwa-in-play · https://freewebtoapp.com/guide-pwa-to-apk-bubblewrap-step-by-step · https://www.freecodecamp.org/news/how-to-convert-your-website-into-an-android-app-using-bubblewrap
- UI style: https://github.com/Motionsites-AI/cinematic-scroll · https://github.com/Vanszs/AntiSlopUI · https://github.com/marketplace/actions/unslop-anti-ai-slop-ui-design-craft-linter
