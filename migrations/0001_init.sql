-- Account owner (single user; email used only as identity label)
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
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
  content TEXT NOT NULL,            -- JSON: scenes, headline, sections (schema Section 11.4)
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
  input_tokens INTEGER,
  output_tokens INTEGER,
  ok INTEGER,
  latency_ms INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE push_subs (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
