# Cadence Secrets Inventory

Never commit secrets, print them to logs, or paste them into chat.

## Where secrets live

| Secret | Local copy | Production location | Purpose | How to rotate |
| --- | --- | --- | --- | --- |
| `SESSION_SECRET` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | HMAC-SHA256 signing key for `cadence_session` cookie | `openssl rand -hex 32` → update `.dev.vars` → `wrangler secret put SESSION_SECRET` (signs out active sessions) |
| `TOKEN_ENC_KEY` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | AES-GCM-256 key encrypting Google OAuth tokens and Gmail App Passwords in D1 | **Caution:** rotating invalidates existing `encrypted_blob` rows. Re-encrypt or delete/reconnect Google & Gmail accounts after rotating |
| `AUTH_USERNAME` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | Random single-user login username | Pick new username → update `.dev.vars` → `wrangler secret put AUTH_USERNAME` |
| `AUTH_PASSWORD` | `.dev.vars` (`chmod 600`) | **Local reference only** (do NOT upload plaintext to Worker) | Plaintext strong password for your password manager | Generate new random password + recompute `AUTH_PASSWORD_HASH` |
| `AUTH_PASSWORD_HASH` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | PBKDF2-SHA256 (`100,000` iterations, salted) hash verified at login | Recompute via `hashPassword` / Node `crypto.pbkdf2Sync` → `wrangler secret put AUTH_PASSWORD_HASH` |
| `APP_PIN` | `.dev.vars` (`chmod 600`) | Legacy fallback only (delete from Worker once `AUTH_PASSWORD_HASH` is set) | Deprecated 6-digit PIN (disabled whenever `AUTH_PASSWORD_HASH` is present) | Remove from Worker with `wrangler secret delete APP_PIN` |
| `GEMINI_API_KEY` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | Google AI Studio API key (server-side proxy only) | Create new key at `https://aistudio.google.com/apikey` → update `.dev.vars` → `wrangler secret put GEMINI_API_KEY` → revoke old key |
| `GOOGLE_CLIENT_ID` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | Google Cloud OAuth 2.0 Web client ID | Rotate in Google Cloud Console → Credentials → update `.dev.vars` → `wrangler secret put GOOGLE_CLIENT_ID` |
| `GOOGLE_CLIENT_SECRET` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | Google Cloud OAuth 2.0 Web client secret | Rotate in Google Cloud Console → update `.dev.vars` → `wrangler secret put GOOGLE_CLIENT_SECRET` |
| `VAPID_PUBLIC_KEY` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | Public P-256 Web Push key served via `/api/push/public-key` | Generate new P-256 pair → upload both VAPID secrets → re-enable push on devices |
| `VAPID_PRIVATE_JWK` | `.dev.vars` (`chmod 600`) | Cloudflare Worker secret | Private P-256 JWK for ES256 VAPID JWT signing | Same as above (must match `VAPID_PUBLIC_KEY`) |
| `ASSETLINKS_SHA256` | `.dev.vars` + `twa/apk-build-info.txt` | Cloudflare Worker secret | Public SHA-256 fingerprint of Android signing cert (comma-separated if multiple) | Only changes if signing keystore changes → `wrangler secret put ASSETLINKS_SHA256` |
| `ANDROID_KEYSTORE_PASSWORD` | `.dev.vars` (`chmod 600`) | GitHub Actions secret | Password protecting `twa/android.keystore` | Back up with `twa/android.keystore` in your password manager |
| `ANDROID_KEY_PASSWORD` | `.dev.vars` (`chmod 600`) | GitHub Actions secret | Password for alias `android` inside `twa/android.keystore` | Same as above |
| `ANDROID_KEYSTORE_BASE64` | derived from `twa/android.keystore` | GitHub Actions secret | Base64-encoded keystore for `.github/workflows/apk.yml` | `base64 -w0 twa/android.keystore` → update GH secret |
| `CLOUDFLARE_API_TOKEN` | none (create in CF Dashboard) | GitHub Actions secret | Scoped CF API token (Workers/KV/D1/R2 edit) for `.github/workflows/deploy.yml` | Rotate in Cloudflare Dashboard → My Profile → API Tokens |
| `CLOUDFLARE_ACCOUNT_ID` | `7727a40cfda886762378166976aaf242` | GitHub Actions secret | Target Cloudflare account ID | Static per account |
| Google OAuth refresh/access tokens | D1 `connections.encrypted_blob` | D1 (AES-GCM encrypted) | Access Tasks, Calendar, Sheets, Docs | Reconnect in Settings → Connections |
| Gmail App Password | D1 `connections.encrypted_blob` | D1 (AES-GCM encrypted) | Read-only IMAP (`993`) + confirm-only SMTP (`465`) | Revoke old App Password at `https://myaccount.google.com/apppasswords` and update in Settings → Connections |

## Backup checklist
- Back up `/home/mreza/Desktop/Sources/TodoApp/cadence/.dev.vars` AND `/home/mreza/Desktop/Sources/TodoApp/cadence/twa/android.keystore` into your password manager immediately.
- Neither file is tracked by git (both are in `.gitignore`).
