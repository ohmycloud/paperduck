#!/bin/sh
set -eu

# Automated Kindle PW3 installation, server switching, script upgrade, and daemon control.
# Works with USBNetwork SSH (Dropbear) and BusyBox ash on Kindle.

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)

KINDLE_TARGET=""
KINDLE_KEY=""
ROUTER_TARGET=""
SERVER_URL=""
DEVICE_NAME="Kindle PW3"
DEVICE_WIDTH=1072
DEVICE_HEIGHT=1448
DEVICE_ID=""
DEVICE_TOKEN=""
FBINK_BIN="/usr/bin/fbink"
INTERVAL=900
FULL_REFRESH_EVERY=12
KIOSK_MODE=0
FRONTLIGHT_LEVEL=""
MODE="install"

usage() {
    cat <<'EOF'
Usage: ./scripts/setup-kindle.sh [options]

Install, reconfigure, upgrade, or manage Paperduck on a jailbroken Kindle PW3.

Connection options:
  --kindle USER@HOST      Kindle SSH target (e.g. root@192.168.1.109).
                          If omitted and --router is given, auto-discovers from DHCP leases.
  -i, --identity FILE     SSH private key for Kindle (defaults to ~/.ssh/kindle_pw3 if present)
  --router USER@HOST      OpenWrt router SSH target (e.g. root@192.168.1.1) for auto-discovery,
                          auto-registration, and --refresh-test
  --server URL            Paperduck server URL (defaults to http://<router-ip>:3000)

Device options (for install mode):
  --name NAME             Device name when auto-registering (default: Kindle PW3)
  --width PX              Screen width (default: 1072)
  --height PX             Screen height (default: 1448)
  --device-id ID          Use existing device ID instead of registering a new device
  --device-token TOKEN    Use existing device token (paired with --device-id)
  --fbink PATH            Path to fbink on Kindle (default: /usr/bin/fbink)
  --interval SECONDS      Initial polling interval (default: 900)
  --full-refresh N        Full flashing refresh every N draws (default: 12)
  --kiosk                 Enable dedicated dashboard mode (KIOSK_MODE=1: no sleep, no status bar)
  --frontlight N          Optional frontlight level in kiosk mode (e.g. 0 to turn off light)

Modes (default: install):
  --upgrade-script        Only update /mnt/us/paperduck/paperduck.sh (keeps paperduck.conf) and restart
  --enable-kiosk          Turn on KIOSK_MODE=1 in existing paperduck.conf, sync paperduck.sh, and restart
  --restore-ui            Stop Paperduck, re-enable Kindle sleep, and start lab126_gui (normal reading UI)
  --refresh-test          Trigger POST /api/devices/refresh and verify Kindle updates within 3s
  --status                Show running Paperduck processes, refresh count, and recent log
  --start                 Start detached Paperduck daemon on Kindle
  --stop                  Stop running Paperduck daemon and child processes on Kindle
  -h, --help              Show this help

Examples:
  # Full install / switch Kindle to OpenWrt 192.168.1.1 (auto-registers device + verifies 200/304 + starts daemon):
  ./scripts/setup-kindle.sh --router root@192.168.1.1 --kindle root@192.168.1.109

  # Upgrade only paperduck.sh on Kindle (preserves existing paperduck.conf):
  ./scripts/setup-kindle.sh --upgrade-script --kindle root@192.168.1.109

  # Test instant manual refresh end-to-end:
  ./scripts/setup-kindle.sh --refresh-test --router root@192.168.1.1 --kindle root@192.168.1.109
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --kindle) KINDLE_TARGET="$2"; shift 2 ;;
        -i|--identity) KINDLE_KEY="$2"; shift 2 ;;
        --router) ROUTER_TARGET="$2"; shift 2 ;;
        --server) SERVER_URL="$2"; shift 2 ;;
        --name) DEVICE_NAME="$2"; shift 2 ;;
        --width) DEVICE_WIDTH="$2"; shift 2 ;;
        --height) DEVICE_HEIGHT="$2"; shift 2 ;;
        --device-id) DEVICE_ID="$2"; shift 2 ;;
        --device-token) DEVICE_TOKEN="$2"; shift 2 ;;
        --fbink) FBINK_BIN="$2"; shift 2 ;;
        --interval) INTERVAL="$2"; shift 2 ;;
        --full-refresh) FULL_REFRESH_EVERY="$2"; shift 2 ;;
        --kiosk) KIOSK_MODE=1; shift ;;
        --frontlight) FRONTLIGHT_LEVEL="$2"; shift 2 ;;
        --upgrade-script) MODE="upgrade-script"; shift ;;
        --enable-kiosk) MODE="enable-kiosk"; KIOSK_MODE=1; shift ;;
        --restore-ui) MODE="restore-ui"; shift ;;
        --refresh-test) MODE="refresh-test"; shift ;;
        --status) MODE="status"; shift ;;
        --start) MODE="start"; shift ;;
        --stop) MODE="stop"; shift ;;
        -h|--help) usage; exit 0 ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

if [ -z "$KINDLE_KEY" ] && [ -f "${HOME:-}/.ssh/kindle_pw3" ]; then
    KINDLE_KEY="$HOME/.ssh/kindle_pw3"
fi

if [ -n "$ROUTER_TARGET" ]; then
    case "$ROUTER_TARGET" in
        *@*) ;;
        *) ROUTER_TARGET="root@$ROUTER_TARGET" ;;
    esac
    ROUTER_HOST="${ROUTER_TARGET#*@}"
    if [ -z "$SERVER_URL" ]; then
        SERVER_URL="http://${ROUTER_HOST}:3000"
    fi
fi

# Auto-discover Kindle IP from OpenWrt DHCP leases (Amazon OUI fc:a6:67 or kindle hostname) if omitted.
if [ -z "$KINDLE_TARGET" ] && [ -n "$ROUTER_TARGET" ]; then
    echo "==> Discovering Kindle IP from $ROUTER_TARGET DHCP leases..."
    FOUND_IP=$(ssh -o BatchMode=yes -o ConnectTimeout=5 "$ROUTER_TARGET" \
        'awk "tolower(\$2) ~ /^(fc:a6:67|f0:27:2d|74:c2:46|44:65:0d|68:37:e9|84:d6:d0)/ || tolower(\$4) ~ /kindle/ {print \$3; exit}" /tmp/dhcp.leases 2>/dev/null || true')
    if [ -n "$FOUND_IP" ]; then
        KINDLE_TARGET="root@$FOUND_IP"
        echo "    Found Kindle: $KINDLE_TARGET"
    fi
fi

if [ -z "$KINDLE_TARGET" ]; then
    echo "Missing Kindle SSH target. Pass --kindle root@<kindle-ip> (or --router root@<router-ip>)." >&2
    exit 2
fi

case "$KINDLE_TARGET" in
    *@*) ;;
    *) KINDLE_TARGET="root@$KINDLE_TARGET" ;;
esac

kindle_ssh() {
    if [ -n "$KINDLE_KEY" ]; then
        ssh -i "$KINDLE_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=8 "$KINDLE_TARGET" "$@"
    else
        ssh -o StrictHostKeyChecking=accept-new -o ConnectTimeout=8 "$KINDLE_TARGET" "$@"
    fi
}

stop_kindle_daemon() {
    kindle_ssh '
        for p in $(ps -ef | awk "/paperduck\.sh/ && !/awk/ {print \$2}"); do
            for c in $(ps -ef | awk -v pp="$p" "\$3==pp {print \$2}"); do
                kill "$c" 2>/dev/null || true
            done
            kill "$p" 2>/dev/null || true
        done
        sleep 1
        rm -rf /mnt/us/paperduck/state/lock
    '
}

start_kindle_daemon() {
    kindle_ssh '
        mkdir -p /mnt/us/paperduck/state
        if command -v setsid >/dev/null 2>&1; then
            setsid /mnt/us/paperduck/paperduck.sh >> /mnt/us/paperduck/state/paperduck.log 2>&1 </dev/null &
        else
            nohup /mnt/us/paperduck/paperduck.sh >> /mnt/us/paperduck/state/paperduck.log 2>&1 </dev/null &
        fi
        sleep 2
        ps -ef | grep -E "paperduck\.sh|curl|sleep" | grep -v grep || true
    '
}

case "$MODE" in
    status)
        kindle_ssh '
            echo "=== Processes ==="
            ps -ef | grep -E "paperduck\.sh|curl|sleep" | grep -v grep || echo "NOT_RUNNING"
            echo "=== State ==="
            echo "count=$(cat /mnt/us/paperduck/state/count 2>/dev/null || echo 0)"
            echo "etag=$(cat /mnt/us/paperduck/state/etag 2>/dev/null || echo none)"
            echo "=== Recent Log ==="
            tail -n 15 /mnt/us/paperduck/state/paperduck.log 2>/dev/null || true
        '
        exit 0
        ;;
    stop)
        echo "==> Stopping Paperduck daemon on $KINDLE_TARGET..."
        stop_kindle_daemon
        echo "Stopped."
        exit 0
        ;;
    start)
        echo "==> Starting Paperduck daemon on $KINDLE_TARGET..."
        start_kindle_daemon
        exit 0
        ;;
    upgrade-script)
        echo "==> Upgrading /mnt/us/paperduck/paperduck.sh on $KINDLE_TARGET..."
        stop_kindle_daemon
        kindle_ssh 'mkdir -p /mnt/us/paperduck/state && cat > /mnt/us/paperduck/paperduck.sh && chmod 700 /mnt/us/paperduck/paperduck.sh' \
            < "$ROOT_DIR/devices/kindle/paperduck.sh"
        start_kindle_daemon
        echo "Script upgrade complete."
        exit 0
        ;;
    enable-kiosk)
        echo "==> Enabling KIOSK_MODE=1 (no sleep, no status bar) on $KINDLE_TARGET..."
        stop_kindle_daemon
        kindle_ssh 'mkdir -p /mnt/us/paperduck/state && cat > /mnt/us/paperduck/paperduck.sh && chmod 700 /mnt/us/paperduck/paperduck.sh' \
            < "$ROOT_DIR/devices/kindle/paperduck.sh"
        kindle_ssh "
            CONF=/mnt/us/paperduck/paperduck.conf
            if [ ! -f \"\$CONF\" ]; then echo 'Missing paperduck.conf; run full install first.' >&2; exit 1; fi
            grep -v -E '^(KIOSK_MODE|FRONTLIGHT_LEVEL)=' \"\$CONF\" > \"\${CONF}.tmp\" || true
            printf 'KIOSK_MODE=1\n' >> \"\${CONF}.tmp\"
            if [ -n '${FRONTLIGHT_LEVEL}' ]; then
                printf 'FRONTLIGHT_LEVEL=%s\n' '${FRONTLIGHT_LEVEL}' >> \"\${CONF}.tmp\"
            fi
            mv \"\${CONF}.tmp\" \"\$CONF\"
            chmod 600 \"\$CONF\"
        "
        start_kindle_daemon
        echo "Kiosk mode enabled! Restore normal Kindle UI anytime with: ./scripts/setup-kindle.sh --restore-ui --kindle $KINDLE_TARGET"
        exit 0
        ;;
    restore-ui)
        echo "==> Stopping Paperduck and restoring normal Kindle UI on $KINDLE_TARGET..."
        stop_kindle_daemon
        kindle_ssh '
            if command -v lipc-set-prop >/dev/null 2>&1; then
                lipc-set-prop com.lab126.powerd preventScreenSaver 0 2>/dev/null || true
            fi
            if command -v start >/dev/null 2>&1; then
                start lab126_gui 2>/dev/null || start framework 2>/dev/null || true
            fi
        '
        echo "Normal Kindle UI and sleep behavior restored."
        exit 0
        ;;
    refresh-test)
        if [ -z "$ROUTER_TARGET" ] || [ -z "$SERVER_URL" ]; then
            echo "--refresh-test requires --router root@<router-ip> (and optionally --server URL)." >&2
            exit 2
        fi
        BEFORE=$(kindle_ssh 'cat /mnt/us/paperduck/state/count 2>/dev/null || echo 0' | tr -d '\r\n ')
        ADMIN_TOKEN=$(ssh -o BatchMode=yes "$ROUTER_TARGET" 'awk "/^PAPERDUCK_ADMIN_TOKEN=/{sub(/^[^=]*=/,\"\"); print}" /etc/paperduck/paperduck.env | tail -n 1')
        echo "==> Triggering manual refresh at ${SERVER_URL%/}/api/devices/refresh (count before: $BEFORE)..."
        RESP=$(curl -fsS -X POST "${SERVER_URL%/}/api/devices/refresh" -H "Authorization: Bearer $ADMIN_TOKEN")
        echo "    Server response: $RESP"
        sleep 3
        AFTER=$(kindle_ssh 'cat /mnt/us/paperduck/state/count 2>/dev/null || echo 0' | tr -d '\r\n ')
        echo "    Kindle count after: $AFTER"
        if [ "$AFTER" -gt "$BEFORE" ] 2>/dev/null; then
            echo "Instant manual refresh verified!"
            exit 0
        else
            echo "Kindle count did not increment within 3s (is Kindle awake and running latest paperduck.sh?)." >&2
            exit 1
        fi
        ;;
esac

# Full install / server-switch mode.
if [ -z "$SERVER_URL" ]; then
    echo "Missing --server URL (or pass --router root@<router-ip> to infer http://<router-ip>:3000)." >&2
    exit 2
fi

TMP_DIR=$(mktemp -d /tmp/pd-kindle.XXXXXX)
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM HUP

if [ -z "$DEVICE_ID" ] || [ -z "$DEVICE_TOKEN" ]; then
    if [ -z "$ROUTER_TARGET" ]; then
        echo "Provide --device-id and --device-token, or pass --router root@<router-ip> to auto-register." >&2
        exit 2
    fi
    echo "==> Registering '$DEVICE_NAME' (${DEVICE_WIDTH}x${DEVICE_HEIGHT}) on $SERVER_URL..."
    ADMIN_TOKEN=$(ssh -o BatchMode=yes "$ROUTER_TARGET" 'awk "/^PAPERDUCK_ADMIN_TOKEN=/{sub(/^[^=]*=/,\"\"); print}" /etc/paperduck/paperduck.env | tail -n 1')
    REG_JSON="$TMP_DIR/device.json"
    curl -fsS -X POST "${SERVER_URL%/}/api/devices" \
        -H "Authorization: Bearer $ADMIN_TOKEN" \
        -H "Content-Type: application/json" \
        -d "{\"name\":\"$DEVICE_NAME\",\"width\":$DEVICE_WIDTH,\"height\":$DEVICE_HEIGHT}" \
        -o "$REG_JSON"
    DEVICE_ID=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['id'])" "$REG_JSON")
    DEVICE_TOKEN=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['token'])" "$REG_JSON")
    echo "    Registered DEVICE_ID=$DEVICE_ID"
fi

ALLOW_HTTP=0
case "$SERVER_URL" in
    http://*) ALLOW_HTTP=1 ;;
esac

CONF_FILE="$TMP_DIR/paperduck.conf"
cat > "$CONF_FILE" <<EOF
SERVER_URL='${SERVER_URL%/}'
ALLOW_HTTP=${ALLOW_HTTP}
DEVICE_ID='${DEVICE_ID}'
DEVICE_TOKEN='${DEVICE_TOKEN}'
STATE_DIR='/mnt/us/paperduck/state'
FBINK='${FBINK_BIN}'
INTERVAL=${INTERVAL}
FULL_REFRESH_EVERY=${FULL_REFRESH_EVERY}
SLEEP_MODE=sleep
KIOSK_MODE=${KIOSK_MODE}
FRONTLIGHT_LEVEL='${FRONTLIGHT_LEVEL}'
EOF

echo "==> Stopping existing daemon and backing up old config on $KINDLE_TARGET..."
stop_kindle_daemon
kindle_ssh '
    mkdir -p /mnt/us/paperduck/state
    if [ -f /mnt/us/paperduck/paperduck.conf ]; then
        cp /mnt/us/paperduck/paperduck.conf /mnt/us/paperduck/paperduck.conf.bak
    fi
    rm -f /mnt/us/paperduck/state/etag /mnt/us/paperduck/state/count
'

echo "==> Uploading latest paperduck.sh and paperduck.conf..."
kindle_ssh 'cat > /mnt/us/paperduck/paperduck.sh && chmod 700 /mnt/us/paperduck/paperduck.sh' \
    < "$ROOT_DIR/devices/kindle/paperduck.sh"
kindle_ssh 'cat > /mnt/us/paperduck/paperduck.conf && chmod 600 /mnt/us/paperduck/paperduck.conf' \
    < "$CONF_FILE"

echo "==> Running two-pass sync verification (200 draw -> 304 no-redraw)..."
kindle_ssh '
    cd /mnt/us/paperduck
    ./paperduck.sh --once
    C1=$(cat state/count)
    ./paperduck.sh --once
    C2=$(cat state/count)
    echo "Pass 1 count=$C1, Pass 2 count=$C2, etag=$(cat state/etag), png=$(wc -c < state/frame.png) bytes"
    [ "$C1" = "1" ] && [ "$C2" = "1" ]
'

echo "==> Starting detached Paperduck polling daemon..."
start_kindle_daemon

echo ""
echo "Kindle setup complete!"
echo "  Kindle:    $KINDLE_TARGET"
echo "  Server:    ${SERVER_URL%/}"
echo "  Device ID: $DEVICE_ID"
