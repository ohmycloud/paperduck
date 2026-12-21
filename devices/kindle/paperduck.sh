#!/bin/sh
# BusyBox-compatible polling client. Run in the foreground (KUAL/service can supervise it).
set -eu
umask 077
CONFIG=${PAPERDUCK_CONFIG:-"$(dirname "$0")/paperduck.conf"}
ONCE=0
while [ "$#" -gt 0 ]; do
    case "$1" in
        --once) ONCE=1; shift ;;
        --config) CONFIG=$2; shift 2 ;;
        *) echo "Usage: $0 [--config FILE] [--once]" >&2; exit 2 ;;
    esac
done
[ -r "$CONFIG" ] || { echo "Missing config: $CONFIG" >&2; exit 1; }
# This is a trusted local shell config. Never source files provided by the server.
. "$CONFIG"
: "${SERVER_URL:?}" "${DEVICE_ID:?}" "${DEVICE_TOKEN:?}"
STATE_DIR=${STATE_DIR:-/mnt/us/paperduck/state}
FBINK=${FBINK:-fbink}
INTERVAL=${INTERVAL:-900}
FULL_REFRESH_EVERY=${FULL_REFRESH_EVERY:-12}
SLEEP_MODE=${SLEEP_MODE:-sleep}
WAIT_CHUNK=${WAIT_CHUNK:-60}
KIOSK_MODE=${KIOSK_MODE:-0}
FRONTLIGHT_LEVEL=${FRONTLIGHT_LEVEL:-}
case "$INTERVAL:$FULL_REFRESH_EVERY:$WAIT_CHUNK" in *[!0-9:]*|:*|*:) echo "Invalid intervals" >&2; exit 1;; esac
[ "$INTERVAL" -ge 60 ] && [ "$INTERVAL" -le 86400 ] && [ "$FULL_REFRESH_EVERY" -ge 1 ] && [ "$WAIT_CHUNK" -ge 1 ] && [ "$WAIT_CHUNK" -le 60 ] || exit 1
case "$SERVER_URL" in
    https://*) ;;
    http://*) [ "${ALLOW_HTTP:-0}" = 1 ] || { echo "HTTP requires ALLOW_HTTP=1 on a trusted LAN" >&2; exit 1; } ;;
    *) echo "SERVER_URL must use http(s)" >&2; exit 1 ;;
esac
command -v curl >/dev/null
command -v "$FBINK" >/dev/null
mkdir -p "$STATE_DIR"
# Prevent concurrent framebuffer writes. Remove a stale lock only after checking no process is running.
mkdir "$STATE_DIR/lock" 2>/dev/null || { echo "Already running, or stale $STATE_DIR/lock" >&2; exit 1; }
TMP=$(mktemp -d "$STATE_DIR/request.XXXXXX")
trap 'rm -rf "$TMP"; rmdir "$STATE_DIR/lock" 2>/dev/null || true' EXIT
trap 'exit 130' INT TERM HUP
COUNT=0
[ ! -r "$STATE_DIR/count" ] || read -r COUNT < "$STATE_DIR/count" || COUNT=0
case "$COUNT" in ''|*[!0-9]*) COUNT=0;; esac
REFRESH_NONCE=0
FORCE_DRAW=0
if [ "$ONCE" -eq 0 ] && [ "$KIOSK_MODE" = 1 ]; then
    # Prevent automatic sleep ("休眠中") and stop Kindle UI (framework + pillow status bar)
    # while keeping wifid/powerd/SSH running. Reversible via `setup-kindle.sh --restore-ui` or reboot.
    if command -v lipc-set-prop >/dev/null 2>&1; then
        lipc-set-prop com.lab126.powerd preventScreenSaver 1 2>/dev/null || true
        case "$FRONTLIGHT_LEVEL" in
            ''|*[!0-9]*) ;;
            *) lipc-set-prop com.lab126.powerd flIntensity "$FRONTLIGHT_LEVEL" 2>/dev/null || true ;;
        esac
    fi
    if command -v stop >/dev/null 2>&1; then
        stop lab126_gui 2>/dev/null || stop framework 2>/dev/null || true
        sleep 4
    fi
    # Force a clean full-screen draw once the Kindle UI layer has exited.
    FORCE_DRAW=1
    COUNT=0
fi
while :; do
    ETAG=""
    # ETag is only valid after a frame has actually been displayed; manual refresh forces a fresh draw.
    if [ "$FORCE_DRAW" -eq 0 ] && [ -s "$STATE_DIR/frame.png" ] && [ -r "$STATE_DIR/etag" ]; then
        read -r ETAG < "$STATE_DIR/etag" || ETAG=""
    fi
    FORCE_DRAW=0
    if [ -n "$ETAG" ]; then
        CODE=$(curl --silent --show-error --connect-timeout 15 --max-time 90 \
            -H "Authorization: Bearer $DEVICE_TOKEN" -H "If-None-Match: $ETAG" \
            -D "$TMP/headers" -o "$TMP/frame.png" -w '%{http_code}' \
            "${SERVER_URL%/}/device/$DEVICE_ID/frame") || CODE=000
    else
        CODE=$(curl --silent --show-error --connect-timeout 15 --max-time 90 \
            -H "Authorization: Bearer $DEVICE_TOKEN" \
            -D "$TMP/headers" -o "$TMP/frame.png" -w '%{http_code}' \
            "${SERVER_URL%/}/device/$DEVICE_ID/frame") || CODE=000
    fi
    SUCCESS=0
    case "$CODE" in
        200)
            MAGIC=$(od -An -tx1 -N8 "$TMP/frame.png" | tr -d ' \n')
            if [ "$MAGIC" = 89504e470d0a1a0a ]; then
                NEXT_COUNT=$((COUNT + 1))
                # -f = flashing refresh; verify flags against the FBInk build on your Kindle.
                if [ "$COUNT" -eq 0 ] || [ $((NEXT_COUNT % FULL_REFRESH_EVERY)) -eq 0 ]; then
                    if "$FBINK" -c -f -g "file=$TMP/frame.png"; then SUCCESS=1; fi
                else
                    if "$FBINK" -g "file=$TMP/frame.png"; then SUCCESS=1; fi
                fi
                if [ "$SUCCESS" -eq 1 ]; then
                    mv "$TMP/frame.png" "$STATE_DIR/frame.png"
                    awk 'tolower($1)=="etag:" {sub(/\r$/, ""); print $2}' "$TMP/headers" > "$TMP/etag"
                    mv "$TMP/etag" "$STATE_DIR/etag"
                    COUNT=$NEXT_COUNT
                    printf '%s\n' "$COUNT" > "$STATE_DIR/count"
                else
                    # Display failure must not acknowledge the newly downloaded ETag.
                    echo "FBInk failed; keeping previous frame and ETag" >&2
                fi
            else
                echo "Server did not return a PNG; keeping old frame" >&2
            fi ;;
        304) SUCCESS=1 ;;
        401|403) echo "Device authorization failed. Check or re-register device." >&2 ;;
        *) echo "Frame fetch failed: HTTP $CODE; keeping old frame" >&2 ;;
    esac
    if [ "$SUCCESS" -eq 1 ]; then
        NEXT=$(awk 'tolower($1)=="x-next-refresh-seconds:" {gsub(/\r/, "", $2); print $2}' "$TMP/headers")
        case "$NEXT" in ''|*[!0-9]*) ;; *) if [ "$NEXT" -ge 60 ] && [ "$NEXT" -le 86400 ]; then INTERVAL=$NEXT; fi;; esac
        NONCE=$(awk 'tolower($1)=="x-refresh-nonce:" {gsub(/\r/, "", $2); print $2}' "$TMP/headers")
        case "$NONCE" in ''|*[!0-9]*) ;; *) REFRESH_NONCE=$NONCE;; esac
    fi
    if [ "$ONCE" -eq 1 ]; then [ "$SUCCESS" -eq 1 ]; exit $?; fi
    # Suspend is opt-in: firmware Wi-Fi recovery and powerd interaction require hardware testing.
    if [ "$SLEEP_MODE" = rtcwake ]; then
        rtcwake -m mem -s "$INTERVAL" || sleep "$INTERVAL"
    else
        # Long-poll /wait in chunks so Web manual refresh wakes Kindle within ~1-2s
        # while still honoring INTERVAL (default 900s) and falling back cleanly offline.
        REMAINING=$INTERVAL
        while [ "$REMAINING" -gt 0 ]; do
            CHUNK=$WAIT_CHUNK
            if [ "$REMAINING" -lt "$CHUNK" ]; then CHUNK=$REMAINING; fi
            T0=$(date +%s)
            WAIT_CODE=$(curl --silent --connect-timeout 10 --max-time $((CHUNK + 10)) \
                -H "Authorization: Bearer $DEVICE_TOKEN" \
                -D "$TMP/wait_headers" -o "$TMP/wait_body" -w '%{http_code}' \
                "${SERVER_URL%/}/device/$DEVICE_ID/wait?timeout=${CHUNK}&since=${REFRESH_NONCE}") || WAIT_CODE=000
            case "$WAIT_CODE" in
                200)
                    NEW_NONCE=$(awk 'tolower($1)=="x-refresh-nonce:" {gsub(/\r/, "", $2); print $2}' "$TMP/wait_headers")
                    case "$NEW_NONCE" in ''|*[!0-9]*) ;; *) REFRESH_NONCE=$NEW_NONCE;; esac
                    FORCE_DRAW=1
                    break
                    ;;
                204)
                    NEW_NONCE=$(awk 'tolower($1)=="x-refresh-nonce:" {gsub(/\r/, "", $2); print $2}' "$TMP/wait_headers")
                    case "$NEW_NONCE" in ''|*[!0-9]*) ;; *) REFRESH_NONCE=$NEW_NONCE;; esac
                    ;;
                *)
                    T1=$(date +%s)
                    ELAPSED=$((T1 - T0))
                    if [ "$ELAPSED" -lt "$CHUNK" ]; then sleep $((CHUNK - ELAPSED)); fi
                    ;;
            esac
            T1=$(date +%s)
            ELAPSED=$((T1 - T0))
            if [ "$ELAPSED" -lt 1 ]; then ELAPSED=1; fi
            REMAINING=$((REMAINING - ELAPSED))
        done
    fi
done
