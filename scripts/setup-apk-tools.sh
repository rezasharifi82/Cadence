#!/usr/bin/env bash
set -euo pipefail

# Cadence Android TWA setup & build script (user-run)
# Installs JDK 17 + @bubblewrap/cli, initializes & builds com.maresha.cadence,
# and writes non-secret build info + SHA-256 fingerprint to twa/apk-build-info.txt.

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TWA_DIR="$REPO_DIR/twa"
MANIFEST_URL="https://cadence.sharifi-mohammadreza2002.workers.dev/manifest.webmanifest"
HOST="cadence.sharifi-mohammadreza2002.workers.dev"
PACKAGE_ID="com.maresha.cadence"
INFO_FILE="$TWA_DIR/apk-build-info.txt"

echo "=== 1) Check/install OpenJDK 17 ==="
if [ ! -d "/usr/lib/jvm/java-17-openjdk-amd64" ]; then
  echo "Installing openjdk-17-jdk via apt..."
  sudo apt-get update
  sudo apt-get install -y openjdk-17-jdk
fi
export JAVA_HOME="/usr/lib/jvm/java-17-openjdk-amd64"
export PATH="$JAVA_HOME/bin:/home/mreza/.npm-global/bin:$PATH"
export GRADLE_OPTS="-Xmx2g"

JAVA_VER="$(java -version 2>&1 | head -n 1)"
echo "Using JAVA_HOME=$JAVA_HOME ($JAVA_VER)"
echo "Using GRADLE_OPTS=$GRADLE_OPTS"

echo "=== 2) Check/install @bubblewrap/cli ==="
if ! command -v bubblewrap >/dev/null 2>&1; then
  echo "Installing @bubblewrap/cli globally via npm..."
  npm i -g @bubblewrap/cli
fi
BW_VER="$(bubblewrap --version 2>&1 | tail -n 1 || echo unknown)"
echo "Bubblewrap version: $BW_VER"

echo "=== 3) Initialize Bubblewrap TWA project ==="
mkdir -p "$TWA_DIR"
cd "$TWA_DIR"

if [ ! -f "$TWA_DIR/twa-manifest.json" ]; then
  echo ""
  echo "When prompted by bubblewrap init, use:"
  echo "  Domain/Host:  $HOST"
  echo "  Package ID:   $PACKAGE_ID"
  echo "  Keystore:     android.keystore"
  echo "  Key alias:    android"
  echo "  (Store your keystore password in your password manager.)"
  echo ""
  bubblewrap init --manifest="$MANIFEST_URL"
else
  echo "Found existing twa/twa-manifest.json; skipping init."
fi

echo "=== 4) Build signed APK & AAB (Gradle -Xmx2g) ==="
bubblewrap build

APK_PATH="$TWA_DIR/app-release-signed.apk"
APK_SIZE="missing"
if [ -f "$APK_PATH" ]; then
  APK_SIZE="$(du -h "$APK_PATH" | cut -f1)"
fi

echo "=== 5) Extract SHA-256 certificate fingerprint (non-secret) ==="
SHA256_FP=""
if [ -f "$TWA_DIR/android.keystore" ]; then
  echo "Enter your android.keystore password below to read the public SHA-256 fingerprint:"
  KEYTOOL_OUT="$(keytool -list -v -keystore "$TWA_DIR/android.keystore" -alias android)"
  SHA256_FP="$(printf '%s\n' "$KEYTOOL_OUT" | grep -m1 'SHA256:' | sed 's/.*SHA256:[[:space:]]*//' | tr -d '[:space:]')"
else
  echo "WARNING: $TWA_DIR/android.keystore not found. Check twa-manifest.json signingKey path."
fi

{
  echo "PACKAGE_ID=$PACKAGE_ID"
  echo "HOST=$HOST"
  echo "MANIFEST_URL=$MANIFEST_URL"
  echo "JAVA_VERSION=$JAVA_VER"
  echo "BUBBLEWRAP_VERSION=$BW_VER"
  echo "APK_PATH=$APK_PATH"
  echo "APK_SIZE=$APK_SIZE"
  echo "SHA256_FINGERPRINT=$SHA256_FP"
  echo "GENERATED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "$INFO_FILE"

echo ""
echo "=== DONE ==="
echo "Saved build reference to: $INFO_FILE"
cat "$INFO_FILE"
echo ""
echo "IMPORTANT: Back up $TWA_DIR/android.keystore and its password to your password manager."
echo "Do NOT commit android.keystore or *.apk to git (already in .gitignore)."
echo "Reply 'done' to the build agent so it can publish ASSETLINKS_SHA256 and verify assetlinks.json live."
