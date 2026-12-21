#!/bin/sh
set -eu

# Unified OpenWrt / ImmortalWrt build, deploy, USB install, and backup entrypoint.
# Wraps deploy/openwrt/build.sh and deploy/openwrt/deploy.sh with optional pre-flight checks.

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)

RUN_CHECKS=0
BUILD_ONLY=0
BUILD_TARGET=""

usage() {
    cat <<'EOF'
Usage: ./scripts/deploy-openwrt.sh [wrapper options] [deploy.sh options] <user@host|host>
       ./scripts/deploy-openwrt.sh --build-only [target]

Wrapper options:
  --check                 Run Rust fmt, clippy, cargo test, and JS/shell checks before building
  --build-only [TARGET]   Only cross-compile static musl bundle (no SSH deploy)
  -h, --help              Show this help (and underlying deploy.sh options)

Common examples:
  # Install or upgrade Paperduck on OpenWrt internal flash (/opt/paperduck):
  ./scripts/deploy-openwrt.sh root@192.168.10.1

  # Install or upgrade Paperduck on router USB storage (/mnt/sda1/paperduck):
  ./scripts/deploy-openwrt.sh --install-dir /mnt/sda1/paperduck root@192.168.1.1

  # Run full test suite first, then build & deploy to USB storage:
  ./scripts/deploy-openwrt.sh --check --install-dir /mnt/sda1/paperduck root@192.168.1.1

  # Consistent SQLite backup before firmware upgrade:
  ./scripts/deploy-openwrt.sh --backup ./paperduck-backup.sqlite root@192.168.1.1

  # Offline cross-compile only:
  ./scripts/deploy-openwrt.sh --build-only aarch64-unknown-linux-musl
EOF
}

# Collect pass-through arguments safely by writing one arg per line or shifting carefully.
PASS_ARGS=""
if [ "$#" -eq 0 ]; then
    usage >&2
    exit 2
fi

for arg in "$@"; do
    case "$arg" in
        -h|--help)
            usage
            echo ""
            echo "--- deploy/openwrt/deploy.sh options ---"
            "$ROOT_DIR/deploy/openwrt/deploy.sh" --help
            exit 0
            ;;
    esac
done

# Extract leading wrapper options before forwarding everything else to deploy/openwrt/deploy.sh.
while [ "$#" -gt 0 ]; do
    case "$1" in
        --check)
            RUN_CHECKS=1
            shift
            ;;
        --build-only)
            BUILD_ONLY=1
            shift
            if [ "$#" -gt 0 ]; then
                BUILD_TARGET="$1"
                shift
            fi
            ;;
        *)
            break
            ;;
    esac
done
unset PASS_ARGS

cd "$ROOT_DIR"

if [ "$RUN_CHECKS" -eq 1 ]; then
    echo "==> Running pre-deploy checks (fmt, clippy, cargo test, JS/shell syntax)..."
    cargo fmt --check
    cargo clippy --all-targets --locked -- -D warnings
    cargo test --locked
    if command -v node >/dev/null 2>&1; then
        node --check web/app.js
    fi
    sh -n devices/kindle/paperduck.sh
    sh -n deploy/openwrt/deploy.sh
    sh -n deploy/openwrt/paperduck.init
fi

if [ "$BUILD_ONLY" -eq 1 ]; then
    if [ -n "$BUILD_TARGET" ]; then
        exec "$ROOT_DIR/deploy/openwrt/build.sh" "$BUILD_TARGET"
    else
        exec "$ROOT_DIR/deploy/openwrt/build.sh"
    fi
fi

if [ "$#" -eq 0 ]; then
    echo "Missing target OpenWrt host (e.g. root@192.168.1.1)." >&2
    usage >&2
    exit 2
fi

exec "$ROOT_DIR/deploy/openwrt/deploy.sh" "$@"
