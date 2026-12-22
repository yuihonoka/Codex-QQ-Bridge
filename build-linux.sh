#!/usr/bin/env bash
set -euo pipefail

# Standard Linux x86_64 build entry point.
# This script is intentionally not intended for the Android ARM64 PRoot environment,
# where Google's x86_64 aapt2 cannot execute.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$ROOT_DIR/android"
SDK_DIR="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Android/Sdk}}"
JDK_VERSION="17"
GRADLE_VERSION="8.9"
AGP_VERSION="8.7.3"
KOTLIN_VERSION="2.0.21"
COMPILE_SDK="35"
MIN_SDK="29"
BUILD_TOOLS_VERSION="35.0.0"

log() { printf '[build-linux] %s\n' "$*"; }
die() { printf '[build-linux] ERROR: %s\n' "$*" >&2; exit 1; }

check_environment() {
  [ "$(uname -s)" = "Linux" ] || die "Linux is required"
  [ "$(uname -m)" = "x86_64" ] || die "standard Linux x86_64 is required (current: $(uname -m)); run this on a Linux x86_64 runner"
  command -v java >/dev/null 2>&1 || die "JDK $JDK_VERSION is required; install OpenJDK $JDK_VERSION and retry"
  java -version 2>&1 | grep -Eq 'version "17(\.|$)' || die "JDK $JDK_VERSION is required (found: $(java -version 2>&1 | head -n1))"
  command -v unzip >/dev/null 2>&1 || die "unzip is required to install Android SDK components"
  [ -x "$ANDROID_DIR/gradlew" ] || die "missing $ANDROID_DIR/gradlew"

  local available_kb
  available_kb="$(df -Pk "$ROOT_DIR" | awk 'NR==2 {print $4}')"
  [ "${available_kb:-0}" -ge 2500000 ] || die "at least 2.5 GiB free disk space is required; available: ${available_kb} KiB"
}

install_sdk_if_needed() {
  local sdkmanager="$SDK_DIR/cmdline-tools/latest/bin/sdkmanager"
  if [ ! -x "$sdkmanager" ]; then
    log "Android SDK command-line tools not found; downloading official commandlinetools"
    mkdir -p "$SDK_DIR/cmdline-tools"
    local zip="$SDK_DIR/cmdline-tools-linux.zip"
    curl -fL --retry 3 --connect-timeout 15 -o "$zip" \
      https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
    rm -rf "$SDK_DIR/cmdline-tools/latest" "$SDK_DIR/cmdline-tools/cmdline-tools"
    unzip -q -o "$zip" -d "$SDK_DIR/cmdline-tools"
    mv "$SDK_DIR/cmdline-tools/cmdline-tools" "$SDK_DIR/cmdline-tools/latest"
    rm -f "$zip"
  fi

  export ANDROID_SDK_ROOT="$SDK_DIR"
  export ANDROID_HOME="$SDK_DIR"
  if [ ! -d "$SDK_DIR/platforms/android-$COMPILE_SDK" ] || \
     [ ! -d "$SDK_DIR/build-tools/$BUILD_TOOLS_VERSION" ] || \
     [ ! -d "$SDK_DIR/platform-tools" ]; then
    log "Installing Android SDK Platform $COMPILE_SDK and Build Tools $BUILD_TOOLS_VERSION"
    yes | "$sdkmanager" --sdk_root="$SDK_DIR" --licenses >/dev/null 2>&1 || true
    "$sdkmanager" --sdk_root="$SDK_DIR" "platform-tools" "platforms;android-$COMPILE_SDK" "build-tools;$BUILD_TOOLS_VERSION"
  fi
}

main() {
  check_environment >/dev/null 2>&1 || {
    # Print the precise failure for callers while keeping the x86_64 guard clear.
    exec 2>&1
    check_environment
  }
  log "Pinned versions: JDK $JDK_VERSION, Gradle $GRADLE_VERSION, AGP $AGP_VERSION, Kotlin $KOTLIN_VERSION, compileSdk $COMPILE_SDK, minSdk $MIN_SDK, buildTools $BUILD_TOOLS_VERSION"
  install_sdk_if_needed
  export JAVA_HOME="${JAVA_HOME:-$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")}"
  export ANDROID_SDK_ROOT="$SDK_DIR"
  export ANDROID_HOME="$SDK_DIR"
  export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$HOME/.gradle}"
  cd "$ANDROID_DIR"
  log "Running unit tests"
  ./gradlew testDebugUnitTest --no-daemon --stacktrace
  log "Building debug APK"
  ./gradlew assembleDebug --no-daemon --stacktrace
  local apk="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
  [ -s "$apk" ] || die "APK was not produced: $apk"
  log "APK: $apk"
  log "Size: $(wc -c < "$apk") bytes"
  log "SHA-256: $(sha256sum "$apk" | awk '{print $1}')"
  log "Build complete"
}

main "$@"
