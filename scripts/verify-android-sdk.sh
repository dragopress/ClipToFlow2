#!/usr/bin/env bash
set -euo pipefail
gradle_file=""
for candidate in app/build.gradle app/build.gradle.kts; do
  if [[ -f "$candidate" ]]; then gradle_file="$candidate"; break; fi
done
if [[ -z "$gradle_file" ]]; then
  echo "No generated app module Gradle file found." >&2
  exit 1
fi
if ! grep -Eq 'minSdk(Version)?[[:space:](=]+26([[:space:])]|$)' "$gradle_file"; then
  echo "Expected minSdk 26 in $gradle_file" >&2
  exit 1
fi
if ! grep -Eq 'targetSdk(Version)?[[:space:](=]+35([[:space:])]|$)' "$gradle_file"; then
  echo "Expected targetSdk 35 in $gradle_file" >&2
  exit 1
fi
echo "Android SDK levels verified: minSdk 26 / targetSdk 35"
