#!/bin/sh
set -eu

# Cross-compile Paperduck as a static musl binary for OpenWrt routers.
# Usage:
#   ./deploy/openwrt/build.sh                         # defaults to aarch64-unknown-linux-musl
#   ./deploy/openwrt/build.sh x86_64-unknown-linux-musl

TARGET="${1:-aarch64-unknown-linux-musl}"
ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
OUT_DIR="$ROOT_DIR/dist/openwrt-$TARGET"

# Prefer the active rustup toolchain's cargo/rustc (so installed musl targets are found).
if command -v rustup >/dev/null 2>&1; then
    RUSTUP_BIN_DIR=$(dirname -- "$(rustup which rustc)")
    PATH="$RUSTUP_BIN_DIR:$PATH"
fi
if [ -d "${HOME:-}/.cargo/bin" ]; then
    case ":$PATH:" in
        *":$HOME/.cargo/bin:"*) ;;
        *) PATH="$PATH:$HOME/.cargo/bin" ;;
    esac
fi
export PATH

case "$TARGET" in
    aarch64-unknown-linux-musl|x86_64-unknown-linux-musl|armv7-unknown-linux-musleabihf)
        ;;
    *)
        echo "Unsupported target: $TARGET" >&2
        echo "Supported: aarch64-unknown-linux-musl, x86_64-unknown-linux-musl, armv7-unknown-linux-musleabihf" >&2
        exit 1
        ;;
esac

if ! command -v cargo-zigbuild >/dev/null 2>&1; then
    echo "cargo-zigbuild not found. Install with:" >&2
    echo "  brew install zig && cargo install cargo-zigbuild" >&2
    exit 1
fi

if ! command -v zig >/dev/null 2>&1; then
    echo "zig not found. Install with: brew install zig" >&2
    exit 1
fi

if ! rustup target list --installed | grep -qx "$TARGET"; then
    echo "Adding Rust target $TARGET..."
    rustup target add "$TARGET"
fi

echo "Building paperduck for $TARGET (release, musl static)..."
cd "$ROOT_DIR"
TARGET_DIR="${CARGO_TARGET_DIR:-$ROOT_DIR/target}"
# Ensure musl static linking for Rust and bundled SQLite.
# Use rust-lld for the final link step (Zig 0.17+ rejects Rust's --fix-cortex-a53-843419 flag)
# while cargo-zigbuild still provides zig cc for compiling bundled C crates such as libsqlite3-sys.
CARGO_TARGET_DIR="$TARGET_DIR" \
RUSTFLAGS="${RUSTFLAGS:-} -C target-feature=+crt-static -C linker=rust-lld -C linker-flavor=ld.lld" \
    cargo zigbuild --locked --release --target "$TARGET"

BIN="$TARGET_DIR/$TARGET/release/paperduck"
if [ ! -f "$BIN" ]; then
    echo "Build finished but binary not found at $BIN" >&2
    exit 1
fi

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"
cp "$BIN" "$OUT_DIR/paperduck"
chmod 755 "$OUT_DIR/paperduck"
cp "$ROOT_DIR/deploy/openwrt/paperduck.init" "$OUT_DIR/paperduck.init"
chmod 755 "$OUT_DIR/paperduck.init"
cp "$ROOT_DIR/deploy/openwrt/paperduck.env.example" "$OUT_DIR/paperduck.env.example"

# Include prebuilt NSH web client if present so /app/ works on the router too.
if [ -f "$ROOT_DIR/clients/app/dist/web/index.html" ]; then
    cp -R "$ROOT_DIR/clients/app/dist/web" "$OUT_DIR/web-app"
    echo "Included NSH web client in $OUT_DIR/web-app"
fi

echo ""
echo "OpenWrt bundle ready: $OUT_DIR"
ls -lh "$OUT_DIR/paperduck"
if command -v file >/dev/null 2>&1; then
    file "$OUT_DIR/paperduck"
fi
