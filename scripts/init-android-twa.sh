#!/usr/bin/env bash
set -euo pipefail

MANIFEST_URL="https://ais-pre-4kczmlnv6aa2mhvmgvp2xp-67055679439.europe-west2.run.app/manifest.webmanifest"

if ! command -v bubblewrap >/dev/null 2>&1; then
  echo "Install Bubblewrap first: npm install --global @bubblewrap/cli"
  exit 1
fi

if [[ -f app/build.gradle || -f app/build.gradle.kts ]]; then
  echo "An Android project already exists. Refusing to overwrite it."
  exit 1
fi

echo "This is a one-time interactive setup. Confirm package ID com.cliptoflow.app."
bubblewrap init --manifest="$MANIFEST_URL" --directory=.
echo
echo "Next:"
echo "1. Verify twa-manifest.json packageId, icons, shortcuts, signingKey."
echo "2. Set minSdk 26 and targetSdk 35 in the generated Gradle config."
echo "3. Commit generated Android Gradle project and twa-manifest.json."
echo "4. Add GitHub signing secrets and replace the assetlinks fingerprint after Play App Signing."
