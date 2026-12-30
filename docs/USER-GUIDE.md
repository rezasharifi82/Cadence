# Cadence — User Guide (Laptop & Android)

Step-by-step instructions to open, unlock, configure, and use **Cadence** every day on your laptop and Android phone.

- **Live App URL:** `https://cadence.sharifi-mohammadreza2002.workers.dev`
- **Android Package ID:** `com.maresha.cadence`
- **Local Signed APK:** `twa/app-release-signed.apk` (`899 KB`)

---

## 1. Read Your Login Credentials (Never Printed in Git or Chat)

Cadence uses a strong random **Username + Password** hashed with **PBKDF2-SHA256** (`100,000` iterations, salted) plus KV brute-force rate limiting (5 failed attempts → 15-minute `429` lockout) and 7-day `HttpOnly` sessions.

Your credentials live locally in `.dev.vars` (`chmod 600`, gitignored). Run this on your laptop terminal whenever you need them:

```bash
cd /home/mreza/Desktop/Sources/TodoApp/cadence
grep -E '^AUTH_(USERNAME|PASSWORD)=' .dev.vars
```

Back up `.dev.vars` and `twa/android.keystore` into your password manager. (The old 6-digit `APP_PIN` is disabled whenever `AUTH_PASSWORD_HASH` is configured.)

---

## 2. Using Cadence on Your Laptop

### Option A — Live Deployed App (Recommended)
1. Open **`https://cadence.sharifi-mohammadreza2002.workers.dev`** in Chrome/Edge/Firefox.
2. Enter your **`AUTH_USERNAME`** and **`AUTH_PASSWORD`** from `.dev.vars` and click **Sign in**.
3. Optional desktop install: click the **Install Cadence** icon in Chrome's address bar to run Cadence as a standalone desktop window with offline support.

### Option B — Local Development Server
```bash
cd /home/mreza/Desktop/Sources/TodoApp/cadence
/home/mreza/.npm-global/bin/wrangler dev --port 8787
```
Then open **`http://127.0.0.1:8787`**. (Add `export PATH="$HOME/.npm-global/bin:$PATH"` to your `~/.bashrc` if you want to run `wrangler` directly.)

### Screens Overview (Navigation Bar)
| Tab | What You Do There |
| --- | --- |
| **Today** | Cinematic scroll-driven morning brief (4 scenes) + live **Today's Calendar** (next 24h) + **Sync Google** button + compact open-task list below. |
| **Chat** | Ping-pong planner powered by Gemini with live 7-day Google Calendar awareness. Proposes editable task/calendar/sheet cards; also answers questions about R2 files, pasted URLs, and unread Gmail. |
| **Tasks** | Quick-add bar at top (calibrated estimate + confirm card), **Sync Google Tasks** button, grouped Today/Next/Done lists, live `mm:ss` timer, detail editor, and actuals prompt. Works offline. |
| **Week** | Live 7-day Google Calendar & task schedule with **+ Add event**, **Remove event**, **Sync Google**, and tap-to-reschedule backlog tasks. |
| **Wrapped** | Nightly animated 6-scene recap (completed count, focus minutes, accuracy, streak, and shareable `1080×1350` PNG download). Supports both scroll scrubbing and Play/Pause auto-advance, plus browsing past wraps. |
| **Accuracy** | Self-improving estimator dashboard: rolling typical error factor (goal `<= 1.2×`), 14-point inline SVG trend chart, per-category calibration factors, and plain-language insights. |
| **Settings** | **The Admin Panel** — configure everything without redeploying (detailed below). |

---

## 3. Using the Settings / Admin Panel

Click the **Settings** tab in the top navigation bar to access every administrative control:

### A. Gemini Models & Budget
- `model_primary` (default `gemini-flash-latest`) — used for chat, morning briefs, evening wraps, and weekly plans.
- `model_lite` (default `gemini-flash-lite-latest`) — used for quick-add parsing and automatic fallback on `429/503`.
- Click **Test** beside either model ID to confirm it responds live before saving.
- **Daily AI budget (RPD)** (default `60`) — hard daily ceiling checked against D1 `agent_runs` (resets midnight Pacific). Match it to your limit on `https://aistudio.google.com/rate-limit`.

### B. Schedule & Timezone
- Set your IANA timezone (e.g., `Asia/Tehran` or `America/New_York`).
- Set **Morning brief time** (default `07:30`), **Evening wrap time** (default `21:30`), and **Weekly plan day** (default Sunday).
- The single `*/15 * * * *` Cloudflare cron checks your local time and generates briefs once per `(date, type)`.

### C. Push Notifications (`VAPID` + `ntfy.sh`)
1. Click **Enable push** and grant browser notification permission.
2. Click **Send test push** to verify an empty-payload tick wakes the Service Worker and opens **Today**.
3. Optional backup: enter a private topic string for `ntfy.sh` to receive mirror notifications on any device running the ntfy app.

### D. Google Accounts & OAuth (Tasks, Calendar, Sheets, Docs)
> **First-time console click (one time):** In Google Cloud Console → **APIs & Services → Credentials → OAuth client ID → Authorized redirect URIs**, make sure this exact URL is added:
> ```text
> https://cadence.sharifi-mohammadreza2002.workers.dev/api/connections/oauth/callback
> ```
> Also verify the OAuth consent screen publishing status is **In production (unverified)** so refresh tokens never hit the 7-day "Testing" expiry.

1. In **Settings → Connections**, click **Add Google account** and give it a label (e.g., `Personal Google`).
2. Click **Connect / Reconnect** → approve Google's unverified-app prompt once.
3. Click **Test** to verify Tasks and Calendar access.
4. You can add multiple Google accounts freely — each is keyed by its own encrypted `connections` row.

### E. Mappings Wizard (Task Lists, Calendars & Google Sheets)
1. Click **Discover** on a connected Google account to list all task lists and calendars, then pick a purpose (`tasks`, `log`, `reference`, etc.) and mark defaults.
2. To connect a Google Sheet: paste the spreadsheet URL or ID, select the tab, click **Preview rows** (shows the first 5 rows), map column letters (`title`, `due`, `status`, `notes`), and save.
3. The Chat agent uses **only** your mapped destinations when proposing writes.

### F. Gmail (IMAP + App Password — No OAuth)
1. Enable 2-Step Verification on your Google account, then open `https://myaccount.google.com/apppasswords` and create an App Password named `Cadence`.
2. In **Settings → Connections → Add Gmail (IMAP + App Password)**, enter your Gmail address and the 16-character App Password (encrypted with AES-GCM before entering D1; never logged).
3. Click **Sync unread** to test read-only `INBOX` access.
4. Use **Compose & Confirm-Send** for deliberate email sending via SMTP `:465` (falls back cleanly to **Copy draft** if blocked).

### G. Uploaded Files (Cloudflare R2)
- Upload `.md`, `.csv`, `.txt`, `.json`, or PDF-extracted text (up to `10 MB` per file, `10 GB` free total).
- Cadence displays live R2 storage usage and lets Chat answer questions directly from your uploaded notes and datasets.

---

## 4. Using Cadence on Your Android Phone

### Option A — Chrome PWA (Fastest, Zero File Transfer)
1. Open Chrome on your Android phone and navigate to:
   ```text
   https://cadence.sharifi-mohammadreza2002.workers.dev
   ```
2. Tap the **⋮** menu → **Add to Home screen** / **Install app**.
3. Open **Cadence** from your home screen, unlock with your 6-digit `APP_PIN`.
4. Go to **Settings → Enable push** → allow notifications → tap **Send test push**.

### Option B — Sideload Signed Android APK (`com.maresha.cadence`)
The signed Trusted Web Activity APK is already built and verified at:
```text
/home/mreza/Desktop/Sources/TodoApp/cadence/twa/app-release-signed.apk
```
And `/.well-known/assetlinks.json` is already live on the Worker so Chrome hides the browser URL bar.

**Method 1: USB / File Transfer (no tools required)**
1. Copy `twa/app-release-signed.apk` from your laptop to your phone's **Downloads** folder (via USB cable, Nearby Share/Quick Share, or Telegram Saved Messages).
2. Tap `app-release-signed.apk` on your phone.
3. When prompted, toggle **Allow from this source** for your file manager and tap **Install**.

**Method 2: `adb install` (if USB debugging is enabled)**
```bash
adb install -r /home/mreza/Desktop/Sources/TodoApp/cadence/twa/app-release-signed.apk
```

**First launch on Android:**
1. Open **Cadence** from the app drawer — it should launch fullscreen with **no Chrome address bar**.
2. Enter your 6-digit `APP_PIN` from `.dev.vars`.
3. Open **Settings → Enable push** → **Allow** notifications → tap **Send test push** and verify tapping the notification lands on **Today**.
4. Press the Android back button and verify navigation returns cleanly without crashing.

*(Future APK builds: push a git tag like `git tag v0.1.0 && git push origin v0.1.0` after adding the 3 `ANDROID_KEYSTORE_*` secrets to GitHub Actions — the APK will be attached automatically to the GitHub Release for one-tap phone download.)*

---

## 5. Quick Troubleshooting

| Symptom | Fix |
| --- | --- |
| Red **Reconnect required** banner | Open **Settings → Connections** → click **Reconnect** (and check OAuth consent status is *In production*). |
| Chat shows *"queued"* or *"budget reached"* | Gemini hit `429` or `budget_rpd`. Cadence auto-falls back to `model_lite`; quotas reset at midnight Pacific. Adjust `budget_rpd` in Settings if needed. |
| Android APK shows Chrome URL bar | Verify `https://cadence.sharifi-mohammadreza2002.workers.dev/.well-known/assetlinks.json` returns `com.maresha.cadence` and matches your cert fingerprint. |
| Need to trigger a brief or wrap right now | See **Force-Run Briefs** in [`docs/runbook.md`](runbook.md#6-force-run-briefs-or-wraps-manually). |
| Lost session or rotating secrets | See [`docs/secrets.md`](secrets.md) and [`docs/runbook.md`](runbook.md). |
