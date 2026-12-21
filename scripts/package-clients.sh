#!/bin/sh
set -eu

# Build, test, package, and optionally install Paperduck cross-platform NSH apps
# (macOS, Android, iOS, Linux, Windows, Web).

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
APP_DIR="$ROOT_DIR/clients/app"
DIST_DIR="$APP_DIR/dist"

TARGETS=""
SKIP_TESTS=0
RENDER_ICON=0
FETCH_CI=0
CI_RUN_ID=""
ANDROID_SDK_ARG=""
JAVA_HOME_ARG=""
IOS_SIGN=""
IOS_PROFILE=""
INSTALL_MACOS=0
INSTALL_ANDROID=0

usage() {
    cat <<'EOF'
Usage: ./scripts/package-clients.sh [options]

Check, test, and package Paperduck NSH 0.9.0 client apps.

Options:
  --targets LIST          Comma-separated targets to build locally:
                            macos,android,ios-simulator,ios,linux,windows,web
                          Default on macOS: macos,android,ios-simulator,ios,web
                          Default on Linux: linux,android,web
  --render-icon           Regenerate clients/app/assets/icon.png from icon.svg first
  --skip-tests            Skip `nsh check` and `nsh test`
  --fetch-ci              Download Linux & Windows packages from the latest GitHub Actions
                          `NSH clients` workflow run via `gh`
  --ci-run ID             Specific GitHub Actions run ID to download with --fetch-ci
  --android-sdk DIR       Explicit ANDROID_HOME path (auto-detected if omitted)
  --java-home DIR         Explicit JAVA_HOME path (prefers ARM64 JDK on Apple Silicon)
  --ios-sign IDENTITY     Apple signing identity for signed iOS `.ipa`
  --ios-profile FILE      Provisioning profile (`.mobileprovision`) for signed iOS `.ipa`
  --install-macos         Copy packaged macOS Paperduck.app into /Applications/
  --install-android       Install packaged Paperduck.apk to connected device via adb
  -h, --help              Show this help

Examples:
  # Package all locally buildable targets on macOS (macOS + Android + iOS + Web):
  ./scripts/package-clients.sh

  # Re-render icon from SVG, package local targets, and pull Linux/Windows from CI:
  ./scripts/package-clients.sh --render-icon --fetch-ci

  # Package and install macOS + Android directly:
  ./scripts/package-clients.sh --targets macos,android --install-macos --install-android
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --targets) TARGETS="$2"; shift 2 ;;
        --render-icon) RENDER_ICON=1; shift ;;
        --skip-tests) SKIP_TESTS=1; shift ;;
        --fetch-ci) FETCH_CI=1; shift ;;
        --ci-run) CI_RUN_ID="$2"; FETCH_CI=1; shift 2 ;;
        --android-sdk) ANDROID_SDK_ARG="$2"; shift 2 ;;
        --java-home) JAVA_HOME_ARG="$2"; shift 2 ;;
        --ios-sign) IOS_SIGN="$2"; shift 2 ;;
        --ios-profile) IOS_PROFILE="$2"; shift 2 ;;
        --install-macos) INSTALL_MACOS=1; shift ;;
        --install-android) INSTALL_ANDROID=1; shift ;;
        -h|--help) usage; exit 0 ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

# Ensure ~/.local/bin is in PATH so `nsh` is found in non-login shells.
if [ -d "${HOME:-}/.local/bin" ]; then
    case ":$PATH:" in
        *":$HOME/.local/bin:"*) ;;
        *) PATH="$HOME/.local/bin:$PATH" ;;
    esac
    export PATH
fi

if ! command -v nsh >/dev/null 2>&1; then
    echo "nsh CLI not found. Install NSH 0.9.0:" >&2
    echo "  curl -fsSL https://nsh.dev/install.sh -o /tmp/install-nsh.sh && NSH_VERSION=v0.9.0 sh /tmp/install-nsh.sh" >&2
    exit 1
fi

HOST_OS=$(uname -s)
if [ -z "$TARGETS" ]; then
    case "$HOST_OS" in
        Darwin) TARGETS="macos,android,ios-simulator,ios,web" ;;
        Linux) TARGETS="linux,android,web" ;;
        *) TARGETS="web" ;;
    esac
fi

detect_android_sdk() {
    if [ -n "$ANDROID_SDK_ARG" ]; then
        printf '%s' "$ANDROID_SDK_ARG"
        return 0
    fi
    if [ -n "${ANDROID_HOME:-}" ] && [ -d "$ANDROID_HOME" ]; then
        printf '%s' "$ANDROID_HOME"
        return 0
    fi
    if [ -n "${ANDROID_SDK_ROOT:-}" ] && [ -d "$ANDROID_SDK_ROOT" ]; then
        printf '%s' "$ANDROID_SDK_ROOT"
        return 0
    fi
    for d in \
        "$HOME/Library/Android/sdk" \
        "$HOME/Android/Sdk" \
        "/opt/homebrew/share/android-commandlinetools" \
        "$ROOT_DIR/../babeldoc-studio/tmp/android-sdk"; do
        if [ -d "$d/platforms" ] || [ -d "$d/build-tools" ]; then
            printf '%s' "$d"
            return 0
        fi
    done
    return 1
}

detect_java_home() {
    if [ -n "$JAVA_HOME_ARG" ]; then
        printf '%s' "$JAVA_HOME_ARG"
        return 0
    fi
    # On Apple Silicon, prefer native ARM64 JDK over an x86_64 JDK that fails with Bad CPU type.
    for d in \
        "/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home" \
        "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home" \
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
        "/Applications/Android Studio.app/Contents/jbr/Contents/Home" \
        "${JAVA_HOME:-}"; do
        if [ -n "$d" ] && [ -x "$d/bin/java" ] && "$d/bin/java" -version >/dev/null 2>&1; then
            printf '%s' "$d"
            return 0
        fi
    done
    return 1
}

cd "$ROOT_DIR"

if [ "$RENDER_ICON" -eq 1 ]; then
    "$SCRIPT_DIR/render-icon.sh"
fi

if [ "$SKIP_TESTS" -eq 0 ]; then
    echo "==> Checking and testing clients/app ($(nsh --version))..."
    nsh check clients/app
    nsh test clients/app
fi

OLD_IFS="$IFS"
IFS=","
for target in $TARGETS; do
    IFS="$OLD_IFS"
    target=$(printf '%s' "$target" | tr -d '[:space:]')
    [ -n "$target" ] || continue
    out="$DIST_DIR/$target"
    echo ""
    echo "==> Packaging target: $target -> $out"
    case "$target" in
        android)
            SDK_DIR=$(detect_android_sdk || true)
            if [ -z "$SDK_DIR" ]; then
                echo "Android SDK not found. Set ANDROID_HOME or pass --android-sdk <dir>." >&2
                exit 1
            fi
            JDK_DIR=$(detect_java_home || true)
            if [ -z "$JDK_DIR" ]; then
                echo "Working JDK not found. Install OpenJDK (brew install openjdk) or pass --java-home <dir>." >&2
                exit 1
            fi
            echo "    ANDROID_HOME=$SDK_DIR"
            echo "    JAVA_HOME=$JDK_DIR"
            ANDROID_HOME="$SDK_DIR" JAVA_HOME="$JDK_DIR" PATH="$JDK_DIR/bin:$PATH" \
                nsh package clients/app --target android --out "$out"
            ;;
        ios)
            if [ -n "$IOS_SIGN" ] && [ -n "$IOS_PROFILE" ]; then
                nsh package clients/app --target ios --out "$out" --sign "$IOS_SIGN" --profile "$IOS_PROFILE"
            else
                nsh package clients/app --target ios --out "$out"
            fi
            ;;
        macos|ios-simulator|linux|windows|web)
            nsh package clients/app --target "$target" --out "$out"
            ;;
        *)
            echo "Unsupported target: $target" >&2
            exit 2
            ;;
    esac
done
IFS="$OLD_IFS"

if [ "$FETCH_CI" -eq 1 ]; then
    if ! command -v gh >/dev/null 2>&1; then
        echo "gh CLI not found; install with: brew install gh" >&2
        exit 1
    fi
    if [ -z "$CI_RUN_ID" ]; then
        CI_RUN_ID=$(gh run list --workflow=clients.yml --status=success --limit 1 --json databaseId --jq '.[0].databaseId')
    fi
    if [ -z "$CI_RUN_ID" ]; then
        echo "No successful GitHub Actions run found for clients.yml." >&2
        exit 1
    fi
    echo ""
    echo "==> Downloading Linux & Windows artifacts from GitHub Actions run #$CI_RUN_ID..."
    rm -rf "$DIST_DIR/linux" "$DIST_DIR/windows"
    mkdir -p "$DIST_DIR/linux" "$DIST_DIR/windows"
    gh run download "$CI_RUN_ID" -n paperduck-linux -D "$DIST_DIR/linux"
    gh run download "$CI_RUN_ID" -n paperduck-windows -D "$DIST_DIR/windows"
fi

if [ "$INSTALL_MACOS" -eq 1 ]; then
    if [ ! -d "$DIST_DIR/macos/Paperduck.app" ]; then
        echo "macOS bundle not found at $DIST_DIR/macos/Paperduck.app" >&2
        exit 1
    fi
    echo "==> Installing Paperduck.app to /Applications/Paperduck.app..."
    rm -rf /Applications/Paperduck.app
    cp -R "$DIST_DIR/macos/Paperduck.app" /Applications/Paperduck.app
fi

if [ "$INSTALL_ANDROID" -eq 1 ]; then
    if [ ! -f "$DIST_DIR/android/Paperduck.apk" ]; then
        echo "Android APK not found at $DIST_DIR/android/Paperduck.apk" >&2
        exit 1
    fi
    SDK_DIR=$(detect_android_sdk || true)
    ADB_BIN=$(command -v adb 2>/dev/null || echo "${SDK_DIR}/platform-tools/adb")
    if [ ! -x "$ADB_BIN" ]; then
        echo "adb not found; install Android platform-tools." >&2
        exit 1
    fi
    echo "==> Installing Paperduck.apk via $ADB_BIN..."
    "$ADB_BIN" install -r "$DIST_DIR/android/Paperduck.apk"
fi

echo ""
echo "=== Packaged client artifacts ($DIST_DIR) ==="
for p in \
    "$DIST_DIR/macos/Paperduck.app" \
    "$DIST_DIR/windows/Paperduck.zip" \
    "$DIST_DIR/linux/Paperduck.tar.gz" \
    "$DIST_DIR/android/Paperduck.apk" \
    "$DIST_DIR/ios/Paperduck.app" \
    "$DIST_DIR/ios/Paperduck.ipa" \
    "$DIST_DIR/ios-simulator/Paperduck.app" \
    "$DIST_DIR/web/Paperduck"; do
    if [ -e "$p" ]; then
        du -sh "$p"
    fi
done
