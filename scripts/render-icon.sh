#!/bin/sh
set -eu

# Render clients/app/assets/icon.png (1024x1024) from clients/app/assets/icon.svg.
# Supports Google Chrome / Chromium headless or librsvg (rsvg-convert).

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
SRC_SVG="${1:-$ROOT_DIR/clients/app/assets/icon.svg}"
OUT_PNG="${2:-$ROOT_DIR/clients/app/assets/icon.png}"

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
    cat <<'EOF'
Usage: ./scripts/render-icon.sh [input.svg] [output.png]

Render a 1024x1024 PNG app icon from the SVG source.
Defaults:
  input.svg  = clients/app/assets/icon.svg
  output.png = clients/app/assets/icon.png
EOF
    exit 0
fi

if [ ! -f "$SRC_SVG" ]; then
    echo "SVG source not found: $SRC_SVG" >&2
    exit 1
fi

mkdir -p "$(dirname -- "$OUT_PNG")"

if command -v rsvg-convert >/dev/null 2>&1; then
    echo "==> Rendering $OUT_PNG via rsvg-convert..."
    rsvg-convert -w 1024 -h 1024 "$SRC_SVG" -o "$OUT_PNG"
else
    CHROME=""
    for candidate in \
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
        "/Applications/Chromium.app/Contents/MacOS/Chromium" \
        "$(command -v google-chrome 2>/dev/null || true)" \
        "$(command -v chromium 2>/dev/null || true)" \
        "$(command -v chromium-browser 2>/dev/null || true)"; do
        if [ -n "$candidate" ] && [ -x "$candidate" ]; then
            CHROME="$candidate"
            break
        fi
    done

    if [ -z "$CHROME" ]; then
        echo "No SVG renderer found. Install Google Chrome/Chromium or librsvg (brew install librsvg)." >&2
        exit 1
    fi

    echo "==> Rendering $OUT_PNG via headless browser ($CHROME)..."
    "$CHROME" \
        --headless=new --disable-gpu --hide-scrollbars \
        --window-size=1024,1024 \
        --screenshot="$OUT_PNG" \
        "file://$SRC_SVG" >/dev/null 2>&1
fi

if [ ! -s "$OUT_PNG" ]; then
    echo "Failed to generate $OUT_PNG" >&2
    exit 1
fi

ls -lh "$OUT_PNG"
if command -v file >/dev/null 2>&1; then
    file "$OUT_PNG"
fi
