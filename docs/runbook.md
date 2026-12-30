# Cadence Operations Runbook

Live app: `https://cadence.sharifi-mohammadreza2002.workers.dev`  
Repo: `https://github.com/rezasharifi82/Cadence`  
Android package ID: `com.maresha.cadence`

## 1. Reconnect a Google Account (and avoid 7-day expiry)
1. In Google Cloud Console → **APIs & Services → OAuth consent screen**: ensure publishing status is **In production (unverified)** (prevents the 7-day refresh-token expiry of "Testing" mode).
2. In **Credentials → OAuth client ID → Authorized redirect URIs**, confirm both URIs exist:
   - `https://cadence.sharifi-mohammadreza2002.workers.dev/api/connections/oauth/callback`
   - `http://127.0.0.1:8787/api/connections/oauth/callback` (for local dev)
3. When Cadence displays the red **Reconnect required** banner (or a connection shows `needs_reauth`), open **Settings → Connections** → click **Reconnect** → accept Google's unverified-app warning once → click **Test**.

## 2. Rotate or Add a Gmail App Password
1. Visit `https://myaccount.google.com/apppasswords` (requires 2-Step Verification).
2. Revoke the old `Cadence` password and create a new 16-character one.
3. Open Cadence **Settings → Connections**, remove/re-add the Gmail IMAP entry (never paste it into chat or `.dev.vars`), and click **Sync unread** to verify.
4. Note: Gmail OAuth scopes are intentionally never used to avoid restricted-scope security assessments.

## 3. Restore or Back Up the Android Signing Keystore
- Keystore path: `twa/android.keystore` (alias `android`). Passwords live in `.dev.vars` (`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`).
- **Back up** both the `.keystore` file and its passwords in your password manager. Losing the keystore means Android will refuse updates over an installed `com.maresha.cadence` APK without uninstalling first.
- **For GitHub Actions tag builds (`apk.yml`):**
  ```bash
  base64 -w0 twa/android.keystore
  ```
  Save that output as GitHub secret `ANDROID_KEYSTORE_BASE64`, plus `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_PASSWORD`.
- **Inspect public fingerprint anytime:**
  ```bash
  ~/.bubblewrap/jdk-17/bin/keytool -list -v -keystore twa/android.keystore -alias android
  ```

## 4. Bump Gemini Models or Daily Budget
1. Open Cadence **Settings → Gemini models & budget**.
2. Update `model_primary` (default `gemini-flash-latest`) or `model_lite` (default `gemini-flash-lite-latest`).
3. Click **Test** beside each field to confirm the model responds before clicking **Save settings**.
4. Adjust **Daily AI budget (RPD)** (default `60`) to match your project quota on `https://aistudio.google.com/rate-limit`.

## 5. Free-Tier Exhaustion Playbook
- **Gemini 429 / RPD hit:** Automatic behavior retries twice with exponential backoff + jitter on `model_primary`, then falls back to `model_lite`, then marks messages queued and postpones cron briefs (`skipped: true`) without crashing. Quotas reset at midnight Pacific.
- **Cloudflare Workers / D1 Free hit:** Workers allow 100k req/day and 10 ms CPU/invocation; D1 allows 5M row reads/day and 100k row writes/day (reset 00:00 UTC). Check usage in Cloudflare Dashboard → Workers & Pages → `cadence`.
- **KV Free writes:** KV is limited to ~1k writes/day; Cadence writes only OAuth state and 10-min Gmail caches to KV. All task/brief/chat writes go to D1.

## 6. Force-Run Briefs or Wraps Manually
```bash
APP_PIN=$(grep '^APP_PIN=' .dev.vars | cut -d= -f2-) \
CADENCE_URL=https://cadence.sharifi-mohammadreza2002.workers.dev \
node scripts/force-brief.ts
```
Replace `force-brief.ts` with `force-wrap.ts` for tonight's Wrapped.

## 7. 7-Day Burn-In Checklist
- Day 1: Install PWA + sideload `twa/app-release-signed.apk`; enable Web Push in Settings; send test push; verify deep-link opens Today.
- Day 2–6: Use quick-add, timer, and completion actuals on >= 10 tasks; confirm **Accuracy** trend updates and estimates calibrate.
- Day 7: Confirm Google OAuth token has **not** expired (proves *In production* status works) and inspect D1 `agent_runs` daily counts stay comfortably under `budget_rpd`.
