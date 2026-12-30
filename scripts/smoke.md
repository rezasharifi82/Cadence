# Cadence End-to-End Smoke Checklist

Run against `https://cadence.sharifi-mohammadreza2002.workers.dev` (PWA + Android APK `com.maresha.cadence`).

- [ ] **Login:** Open URL (or APK), enter `APP_PIN` from `.dev.vars`, confirm unlock and `/api/me` session persists on reload.
- [ ] **Google OAuth:** Settings → Connections → add Google account → consent → confirm status `active` and no `needs_reauth` banner.
- [ ] **Mappings:** Load lists & calendars → map default task list & calendar → preview a Google Sheet (first 5 rows) → map columns (`title`, `due`, `status`, `category`, `notes`) → save.
- [ ] **Gmail IMAP:** Settings → Connections → add Gmail with 16-char App Password → click **Sync unread** → ask Chat `"What's unread in my Gmail?"`.
- [ ] **R2 Files & Webfetch:** Upload a `.md` or `.csv` file in Settings → ask Chat about its contents; paste a public URL in Chat → confirm summary.
- [ ] **Quick-Add & Estimator:** Tasks → quick-add a task → confirm calibrated preview → start/stop timer or complete with actual minutes → verify **Accuracy** screen shows updated factor and trend point.
- [ ] **Chat → Proposal → Real Google Writes:** Start a Chat thread (e.g. `"I need to prep for my databases exam"`) → answer clarifying questions (<= 5) → edit proposal card → **Confirm plan** → verify the item exists in **Google Tasks**, **Google Calendar**, and **Google Sheets**.
- [ ] **Morning Brief & Wrapped:** Generate morning brief → scrub **Today** forward AND backward → check `prefers-reduced-motion` static fallback → generate **Wrapped** → step/play through scenes → download 1080×1350 PNG share card.
- [ ] **Weekly Plan:** Open **Week** → generate weekly plan → tap-reschedule a task to another day.
- [ ] **Push & Offline:** Settings → **Enable push** → **Send test push** → confirm notification arrives and opens `Today`; toggle airplane mode, mark a task done, reconnect, and verify offline queue syncs.
- [ ] **Install PWA & Android APK:** Confirm desktop/mobile Chrome installs PWA standalone; sideload `twa/app-release-signed.apk` on Android and verify standalone mode (no browser URL bar), back button, and push notification deep-link.
