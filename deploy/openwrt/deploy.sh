#!/bin/sh
set -eu

# Automated, idempotent deployment / upgrade / sysupgrade-recovery / backup tool
# for running Paperduck on any OpenWrt router (aarch64, x86_64, armv7).

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)

SSH_PORT=22
SSH_IDENTITY=""
INSTALL_DIR="/opt/paperduck"
BIND_OVERRIDE=""
HTTP_PORT=3000
TIMEZONE="Asia/Shanghai"
FONT_PATH=""
FORCE_FONTS=0
NO_BUILD=0
MIGRATE_DB=""
FORCE_DB=0
SYSUPGRADE_PRESERVE_ALL=0
BACKUP_OUT=""
TARGET_HOST=""

usage() {
    cat <<'EOF'
Usage: ./deploy/openwrt/deploy.sh [options] <user@host|host>

Deploy, upgrade, restore after OpenWrt sysupgrade, or back up Paperduck.

Options:
  -p, --port PORT              SSH port (default: 22)
  -i, --identity FILE          SSH private key file
  --install-dir DIR            Remote install directory (default: /opt/paperduck)
  --bind IP:PORT               Override PAPERDUCK_BIND for fresh installs (default: <lan-ip>:3000)
  --http-port PORT             HTTP listen port for fresh installs (default: 3000)
  --timezone TZ                Timezone for fresh installs (default: Asia/Shanghai)
  --font PATH                  Local Chinese font file or directory
                               (default: reuse router fonts, or auto-extract macOS PingFang SC)
  --force-fonts                Always re-upload local fonts even if matching files exist on router
  --no-build                   Reuse existing dist/openwrt-<target> without rebuilding
  --migrate-db FILE            Upload a local SQLite database (refuses to overwrite unless --force-db)
  --force-db                   Allow overwriting an existing remote SQLite database with --migrate-db
  --sysupgrade-preserve-all    Also keep binary, fonts, and init script in /etc/sysupgrade.conf
                               (default preserves /etc/paperduck/paperduck.env and data directory)
  --backup FILE                Stop service, download consistent SQLite backup to FILE, restart, exit
  -h, --help                   Show this help message

Examples:
  # Fresh install or idempotent upgrade / post-sysupgrade restore:
  ./deploy/openwrt/deploy.sh root@192.168.10.1

  # Deploy to another OpenWrt router with custom font and USB storage:
  ./deploy/openwrt/deploy.sh --install-dir /mnt/sda1/paperduck --font ~/fonts/NotoSansSC root@192.168.1.1

  # Keep binary + fonts + init script across sysupgrade too (recommended when RAM >= 256MB):
  ./deploy/openwrt/deploy.sh --sysupgrade-preserve-all root@192.168.10.1

  # Consistent SQLite backup before firmware upgrade:
  ./deploy/openwrt/deploy.sh --backup ./paperduck-backup.sqlite root@192.168.10.1
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        -p|--port) SSH_PORT="$2"; shift 2 ;;
        -i|--identity) SSH_IDENTITY="$2"; shift 2 ;;
        --install-dir) INSTALL_DIR="${2%/}"; shift 2 ;;
        --bind) BIND_OVERRIDE="$2"; shift 2 ;;
        --http-port) HTTP_PORT="$2"; shift 2 ;;
        --timezone) TIMEZONE="$2"; shift 2 ;;
        --font) FONT_PATH="$2"; shift 2 ;;
        --force-fonts) FORCE_FONTS=1; shift ;;
        --no-build) NO_BUILD=1; shift ;;
        --migrate-db) MIGRATE_DB="$2"; shift 2 ;;
        --force-db) FORCE_DB=1; shift ;;
        --sysupgrade-preserve-all) SYSUPGRADE_PRESERVE_ALL=1; shift ;;
        --backup) BACKUP_OUT="$2"; shift 2 ;;
        -h|--help) usage; exit 0 ;;
        -*)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 2
            ;;
        *)
            if [ -n "$TARGET_HOST" ]; then
                echo "Unexpected extra argument: $1" >&2
                usage >&2
                exit 2
            fi
            TARGET_HOST="$1"
            shift
            ;;
    esac
done

if [ -z "$TARGET_HOST" ]; then
    echo "Missing target OpenWrt host (e.g. root@192.168.10.1)." >&2
    usage >&2
    exit 2
fi

case "$TARGET_HOST" in
    *@*) SSH_TARGET="$TARGET_HOST" ;;
    *) SSH_TARGET="root@$TARGET_HOST" ;;
esac
SSH_HOST="${SSH_TARGET#*@}"

case "$INSTALL_DIR" in
    /*) ;;
    *)
        echo "--install-dir must be an absolute path: $INSTALL_DIR" >&2
        exit 2
        ;;
esac

if [ -n "$MIGRATE_DB" ] && [ ! -f "$MIGRATE_DB" ]; then
    echo "Database file not found: $MIGRATE_DB" >&2
    exit 1
fi

TMP_DIR=$(mktemp -d /tmp/pd-owrt.XXXXXX)
CTRL_SOCK="$TMP_DIR/ssh.sock"

cleanup() {
    if [ -S "$CTRL_SOCK" ]; then
        ssh -S "$CTRL_SOCK" -O exit "$SSH_TARGET" >/dev/null 2>&1 || true
    fi
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM HUP

open_ssh_master() {
    if [ -n "$SSH_IDENTITY" ]; then
        ssh -p "$SSH_PORT" -i "$SSH_IDENTITY" \
            -M -f -N -o ControlPath="$CTRL_SOCK" -o ConnectTimeout=10 \
            "$SSH_TARGET" </dev/null
    else
        ssh -p "$SSH_PORT" \
            -M -f -N -o ControlPath="$CTRL_SOCK" -o ConnectTimeout=10 \
            "$SSH_TARGET" </dev/null
    fi
}

ssh_exec() {
    if [ -n "$SSH_IDENTITY" ]; then
        ssh -p "$SSH_PORT" -i "$SSH_IDENTITY" \
            -o ControlMaster=no -o ControlPath="$CTRL_SOCK" -o ConnectTimeout=10 \
            "$SSH_TARGET" "$@"
    else
        ssh -p "$SSH_PORT" \
            -o ControlMaster=no -o ControlPath="$CTRL_SOCK" -o ConnectTimeout=10 \
            "$SSH_TARGET" "$@"
    fi
}

# Upload via SSH stdin so deployment works even on minimal OpenWrt images without sftp-server or scp.
upload_file() {
    local_file="$1"
    remote_file="$2"
    mode="$3"
    remote_tmp="${remote_file}.tmp.$$"
    ssh_exec "cat > '$remote_tmp' && chmod '$mode' '$remote_tmp' && mv -f '$remote_tmp' '$remote_file'" < "$local_file"
}

file_size_bytes() {
    wc -c < "$1" | tr -d '[:space:]'
}

generate_token() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 32
    else
        od -An -tx1 -N32 /dev/urandom | tr -d ' \n'
    fi
}

echo "==> Connecting to $SSH_TARGET (port $SSH_PORT)..."
open_ssh_master
PROBE_OUT=$(ssh_exec '
    ARCH=$(uname -m)
    LAN_IP=$(uci -q get network.lan.ipaddr 2>/dev/null | awk "{print \$1}" | cut -d/ -f1 || true)
    HAS_ENV=0
    ENV_BIND=""
    ENV_DB=""
    if [ -r /etc/paperduck/paperduck.env ]; then
        HAS_ENV=1
        ENV_BIND=$(awk "/^PAPERDUCK_BIND=/{sub(/^[^=]*=/,\"\"); val=\$0} END{print val}" /etc/paperduck/paperduck.env | tr -d "\"'\''")
        ENV_DB=$(awk "/^DATABASE_URL=/{sub(/^[^=]*=/,\"\"); val=\$0} END{print val}" /etc/paperduck/paperduck.env | tr -d "\"'\''")
    fi
    TMPFS_KB=$(df -k /tmp 2>/dev/null | awk "NR==2{print \$4}" || echo 0)
    printf "ARCH=%s\nLAN_IP=%s\nHAS_ENV=%s\nENV_BIND=%s\nENV_DB=%s\nTMPFS_KB=%s\n" \
        "$ARCH" "$LAN_IP" "$HAS_ENV" "$ENV_BIND" "$ENV_DB" "$TMPFS_KB"
')

REMOTE_ARCH=$(printf '%s\n' "$PROBE_OUT" | awk -F= '$1=="ARCH"{print $2}')
REMOTE_LAN_IP=$(printf '%s\n' "$PROBE_OUT" | awk -F= '$1=="LAN_IP"{print $2}')
HAS_ENV=$(printf '%s\n' "$PROBE_OUT" | awk -F= '$1=="HAS_ENV"{print $2}')
ENV_BIND=$(printf '%s\n' "$PROBE_OUT" | awk -F= '$1=="ENV_BIND"{print $2}')
ENV_DB=$(printf '%s\n' "$PROBE_OUT" | awk -F= '$1=="ENV_DB"{print $2}')
TMPFS_KB=$(printf '%s\n' "$PROBE_OUT" | awk -F= '$1=="TMPFS_KB"{print $2}')

# Derive active remote DB path and data directory.
if [ -n "$ENV_DB" ]; then
    case "$ENV_DB" in
        sqlite:///*)
            REMOTE_DB_PATH="${ENV_DB#sqlite://}"
            REMOTE_DB_PATH="${REMOTE_DB_PATH%%\?*}"
            ;;
        *)
            REMOTE_DB_PATH="$INSTALL_DIR/data/paperduck.sqlite"
            ;;
    esac
else
    REMOTE_DB_PATH="$INSTALL_DIR/data/paperduck.sqlite"
fi
REMOTE_DATA_DIR=$(dirname "$REMOTE_DB_PATH")

# Backup mode: quiesce service, stream consistent SQLite DB, restart service, exit.
if [ -n "$BACKUP_OUT" ]; then
    echo "==> Creating consistent SQLite backup from $SSH_TARGET:$REMOTE_DB_PATH..."
    OUT_PARENT=$(dirname "$BACKUP_OUT")
    mkdir -p "$OUT_PARENT"
    WAS_RUNNING=$(ssh_exec 'if [ -x /etc/init.d/paperduck ] && /etc/init.d/paperduck running 2>/dev/null; then echo 1; else echo 0; fi')
    if [ "$WAS_RUNNING" = "1" ]; then
        ssh_exec '/etc/init.d/paperduck stop'
        sleep 1
    fi
    BACKUP_OK=0
    if ssh_exec "[ -r '$REMOTE_DB_PATH' ]"; then
        ssh_exec "cat '$REMOTE_DB_PATH'" > "${BACKUP_OUT}.tmp" && mv -f "${BACKUP_OUT}.tmp" "$BACKUP_OUT" && BACKUP_OK=1
    else
        echo "Remote database not found: $REMOTE_DB_PATH" >&2
    fi
    if [ "$WAS_RUNNING" = "1" ]; then
        ssh_exec '/etc/init.d/paperduck start'
    fi
    if [ "$BACKUP_OK" != "1" ]; then
        rm -f "${BACKUP_OUT}.tmp"
        exit 1
    fi
    echo "Backup saved: $BACKUP_OUT ($(file_size_bytes "$BACKUP_OUT") bytes)"
    exit 0
fi

case "$REMOTE_ARCH" in
    aarch64|arm64) RUST_TARGET="aarch64-unknown-linux-musl" ;;
    x86_64|amd64) RUST_TARGET="x86_64-unknown-linux-musl" ;;
    armv7l|armv7*) RUST_TARGET="armv7-unknown-linux-musleabihf" ;;
    *)
        echo "Unsupported OpenWrt CPU architecture: $REMOTE_ARCH" >&2
        echo "Supported: aarch64, x86_64, armv7l" >&2
        exit 1
        ;;
esac

echo "    Detected architecture: $REMOTE_ARCH -> $RUST_TARGET"
if [ -n "$REMOTE_LAN_IP" ]; then
    echo "    Detected LAN IP:       $REMOTE_LAN_IP"
fi

BUNDLE_DIR="$ROOT_DIR/dist/openwrt-$RUST_TARGET"
if [ "$NO_BUILD" -eq 0 ] || [ ! -x "$BUNDLE_DIR/paperduck" ]; then
    echo "==> Building OpenWrt static bundle ($RUST_TARGET)..."
    "$SCRIPT_DIR/build.sh" "$RUST_TARGET"
else
    echo "==> Reusing existing bundle: $BUNDLE_DIR"
fi

# Resolve Chinese fonts: reuse existing router fonts on upgrade unless --font or --force-fonts is set.
REMOTE_FONTS=$(ssh_exec "if [ -d '$INSTALL_DIR/fonts' ]; then for f in '$INSTALL_DIR/fonts'/*.ttf '$INSTALL_DIR/fonts'/*.otf '$INSTALL_DIR/fonts'/*.ttc; do if [ -f \"\$f\" ]; then printf '%s %s\n' \"\$(basename \"\$f\")\" \"\$(wc -c < \"\$f\" | tr -d '[:space:]')\"; fi; done; fi")

FONT_FILES_LIST="$TMP_DIR/fonts.list"
: > "$FONT_FILES_LIST"

if [ -n "$FONT_PATH" ]; then
    if [ -d "$FONT_PATH" ]; then
        for f in "$FONT_PATH"/*.ttf "$FONT_PATH"/*.otf "$FONT_PATH"/*.ttc "$FONT_PATH"/*.TTF "$FONT_PATH"/*.OTF "$FONT_PATH"/*.TTC; do
            if [ -f "$f" ]; then printf '%s\n' "$f" >> "$FONT_FILES_LIST"; fi
        done
    elif [ -f "$FONT_PATH" ]; then
        printf '%s\n' "$FONT_PATH" >> "$FONT_FILES_LIST"
    else
        echo "Font path not found: $FONT_PATH" >&2
        exit 1
    fi
    if [ ! -s "$FONT_FILES_LIST" ]; then
        echo "No .ttf/.otf/.ttc font files found in: $FONT_PATH" >&2
        exit 1
    fi
elif [ "$FORCE_FONTS" -eq 0 ] && [ -n "$REMOTE_FONTS" ]; then
    echo "==> Keeping existing fonts in $INSTALL_DIR/fonts (pass --force-fonts or --font to replace)."
else
    if [ "$(uname -s)" = "Darwin" ] && command -v python3 >/dev/null 2>&1; then
        AUTO_FONT_DIR="$ROOT_DIR/dist/fonts-pingfang-sc"
        echo "==> Preparing lightweight PingFang SC fonts (Regular + Semibold)..."
        python3 "$SCRIPT_DIR/extract_macos_fonts.py" "$AUTO_FONT_DIR"
        for f in "$AUTO_FONT_DIR"/*.ttf; do
            if [ -f "$f" ]; then printf '%s\n' "$f" >> "$FONT_FILES_LIST"; fi
        done
    else
        for candidate in \
            /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc \
            /usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc \
            /usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf; do
            if [ -f "$candidate" ]; then
                printf '%s\n' "$candidate" >> "$FONT_FILES_LIST"
                break
            fi
        done
        if [ ! -s "$FONT_FILES_LIST" ]; then
            echo "No local Chinese font found automatically. Pass --font <file-or-dir>." >&2
            exit 1
        fi
    fi
fi

# Determine which fonts actually need uploading and calculate required disk space.
FONTS_TO_UPLOAD="$TMP_DIR/fonts.upload"
: > "$FONTS_TO_UPLOAD"
NEEDED_BYTES=$(file_size_bytes "$BUNDLE_DIR/paperduck")

while IFS= read -r fpath; do
    [ -n "$fpath" ] || continue
    fname=$(basename "$fpath")
    fsize=$(file_size_bytes "$fpath")
    if [ "$FORCE_FONTS" -eq 0 ] && printf '%s\n' "$REMOTE_FONTS" | grep -Fxq "$fname $fsize"; then
        echo "    Font already up to date on router: $fname ($fsize bytes)"
    else
        printf '%s\n' "$fpath" >> "$FONTS_TO_UPLOAD"
        NEEDED_BYTES=$((NEEDED_BYTES + fsize))
    fi
done < "$FONT_FILES_LIST"

if [ -n "$MIGRATE_DB" ]; then
    NEEDED_BYTES=$((NEEDED_BYTES + $(file_size_bytes "$MIGRATE_DB")))
fi

# Check free space on the router filesystem hosting INSTALL_DIR.
AVAIL_KB=$(ssh_exec "
    p='$INSTALL_DIR'
    while [ ! -d \"\$p\" ] && [ \"\$p\" != '/' ]; do p=\$(dirname \"\$p\"); done
    df -k \"\$p\" | awk 'NR==2{print \$4}'
")
# Replacing an existing binary still temporarily needs its size during atomic upload.
NEEDED_KB=$(((NEEDED_BYTES + 1023) / 1024 + 4096))
echo "==> Router free space at $INSTALL_DIR: $((AVAIL_KB / 1024)) MB (need ~$((NEEDED_KB / 1024)) MB incl. 4 MB headroom)"
if [ "$AVAIL_KB" -lt "$NEEDED_KB" ]; then
    echo "Insufficient free space on router ($AVAIL_KB KB available, $NEEDED_KB KB needed)." >&2
    echo "Tip: use --install-dir /mnt/sda1/paperduck on USB storage, or provide a smaller single-weight --font." >&2
    exit 1
fi

echo "==> Preparing remote directories and stopping existing service (if running)..."
ssh_exec "
    mkdir -p '$INSTALL_DIR/fonts' '$REMOTE_DATA_DIR' /etc/paperduck
    if [ -x /etc/init.d/paperduck ]; then
        /etc/init.d/paperduck stop 2>/dev/null || true
    fi
    sleep 1
"

echo "==> Uploading Paperduck binary and procd init script..."
upload_file "$BUNDLE_DIR/paperduck" "$INSTALL_DIR/paperduck" 755
upload_file "$SCRIPT_DIR/paperduck.init" "/etc/init.d/paperduck" 755

# When installed on external storage (/mnt/*), add a block hotplug hook so
# Paperduck starts automatically if the USB mount finishes after S95paperduck.
HAS_USB_HOTPLUG=0
case "$INSTALL_DIR" in
    /mnt/*)
        HOTPLUG_TMP="$TMP_DIR/99-paperduck"
        cat > "$HOTPLUG_TMP" <<'EOF'
#!/bin/sh
[ "$ACTION" = "add" ] || exit 0
[ -x /etc/init.d/paperduck ] || exit 0
/etc/init.d/paperduck enabled 2>/dev/null || exit 0
/etc/init.d/paperduck running 2>/dev/null && exit 0
(
    sleep 2
    /etc/init.d/paperduck running 2>/dev/null || /etc/init.d/paperduck start
) >/dev/null 2>&1 &
EOF
        ssh_exec 'mkdir -p /etc/hotplug.d/block'
        upload_file "$HOTPLUG_TMP" "/etc/hotplug.d/block/99-paperduck" 755
        HAS_USB_HOTPLUG=1
        ;;
esac

if [ -s "$FONTS_TO_UPLOAD" ]; then
    echo "==> Uploading Chinese fonts to $INSTALL_DIR/fonts/..."
    while IFS= read -r fpath; do
        [ -n "$fpath" ] || continue
        fname=$(basename "$fpath")
        echo "    -> $fname ($(($(file_size_bytes "$fpath") / 1024 / 1024)) MB)"
        upload_file "$fpath" "$INSTALL_DIR/fonts/$fname" 644
    done < "$FONTS_TO_UPLOAD"
fi

HAS_WEB_APP=0
if [ -d "$BUNDLE_DIR/web-app" ]; then
    echo "==> Uploading bundled NSH web client to $INSTALL_DIR/web-app/..."
    (cd "$BUNDLE_DIR" && tar -cf - web-app) | ssh_exec "rm -rf '$INSTALL_DIR/web-app' && tar -xf - -C '$INSTALL_DIR'"
    HAS_WEB_APP=1
fi

if [ -n "$MIGRATE_DB" ]; then
    REMOTE_DB_EXISTS=$(ssh_exec "if [ -s '$REMOTE_DB_PATH' ]; then echo 1; else echo 0; fi")
    if [ "$REMOTE_DB_EXISTS" = "1" ] && [ "$FORCE_DB" -ne 1 ]; then
        echo "Remote database already exists at $REMOTE_DB_PATH; refusing to overwrite (pass --force-db to replace)." >&2
        exit 1
    fi
    echo "==> Uploading SQLite database to $REMOTE_DB_PATH..."
    ssh_exec "rm -f '${REMOTE_DB_PATH}-wal' '${REMOTE_DB_PATH}-shm'"
    upload_file "$MIGRATE_DB" "$REMOTE_DB_PATH" 600
fi

CREATED_NEW_ENV=0
if [ "$HAS_ENV" = "1" ]; then
    echo "==> Keeping existing /etc/paperduck/paperduck.env (preserving token and settings)."
    EFFECTIVE_BIND="${ENV_BIND:-${REMOTE_LAN_IP:-$SSH_HOST}:$HTTP_PORT}"
else
    if [ -n "$BIND_OVERRIDE" ]; then
        EFFECTIVE_BIND="$BIND_OVERRIDE"
    elif [ -n "$REMOTE_LAN_IP" ]; then
        EFFECTIVE_BIND="${REMOTE_LAN_IP}:${HTTP_PORT}"
    else
        EFFECTIVE_BIND="${SSH_HOST}:${HTTP_PORT}"
    fi
    ADMIN_TOKEN=$(generate_token)
    LOCAL_ENV="$TMP_DIR/paperduck.env"
    {
        printf '# Paperduck OpenWrt configuration (managed by deploy.sh)\n'
        printf 'PAPERDUCK_BIND=%s\n' "$EFFECTIVE_BIND"
        printf 'PAPERDUCK_ADMIN_TOKEN=%s\n' "$ADMIN_TOKEN"
        printf 'DATABASE_URL=sqlite://%s?mode=rwc\n' "$REMOTE_DB_PATH"
        printf 'PAPERDUCK_TIMEZONE=%s\n' "$TIMEZONE"
        printf 'PAPERDUCK_FONT=%s/fonts\n' "$INSTALL_DIR"
        if [ "$INSTALL_DIR" != "/opt/paperduck" ]; then
            printf 'PAPERDUCK_BIN=%s/paperduck\n' "$INSTALL_DIR"
        fi
        if [ "$HAS_WEB_APP" -eq 1 ]; then
            printf 'PAPERDUCK_APP_DIR=%s/web-app\n' "$INSTALL_DIR"
        fi
        printf 'RUST_LOG=paperduck=info,tower_http=warn\n'
    } > "$LOCAL_ENV"
    echo "==> Writing fresh /etc/paperduck/paperduck.env (bind: $EFFECTIVE_BIND)..."
    upload_file "$LOCAL_ENV" "/etc/paperduck/paperduck.env" 600
    CREATED_NEW_ENV=1
fi

# Register sysupgrade persistence idempotently.
# External /mnt/* storage already survives sysupgrade untouched and must not be
# packed into the RAM-backed /tmp/sysupgrade.tgz archive.
SYSUPGRADE_BLOCK="$TMP_DIR/sysupgrade.block"
{
    printf '# BEGIN paperduck\n'
    printf '/etc/paperduck/paperduck.env\n'
    if [ "$HAS_USB_HOTPLUG" -eq 1 ]; then
        printf '/etc/init.d/paperduck\n'
        printf '/etc/rc.d/S95paperduck\n'
        printf '/etc/hotplug.d/block/99-paperduck\n'
        case "$REMOTE_DATA_DIR" in
            /mnt/*) ;;
            *) printf '%s\n' "$REMOTE_DATA_DIR" ;;
        esac
    elif [ "$SYSUPGRADE_PRESERVE_ALL" -eq 1 ]; then
        if [ "${TMPFS_KB:-0}" -gt 0 ] && [ "$TMPFS_KB" -lt 131072 ]; then
            echo "Warning: router /tmp tmpfs is $((TMPFS_KB / 1024)) MB; preserving full binary+fonts during sysupgrade may require more RAM." >&2
        fi
        printf '/etc/init.d/paperduck\n'
        printf '/etc/rc.d/S95paperduck\n'
        printf '%s\n' "$INSTALL_DIR"
        case "$REMOTE_DATA_DIR" in
            "$INSTALL_DIR"|"$INSTALL_DIR"/*) ;;
            *) printf '%s\n' "$REMOTE_DATA_DIR" ;;
        esac
    else
        case "$REMOTE_DATA_DIR" in
            /mnt/*) ;;
            *) printf '%s\n' "$REMOTE_DATA_DIR" ;;
        esac
    fi
    printf '# END paperduck\n'
} > "$SYSUPGRADE_BLOCK"

echo "==> Updating /etc/sysupgrade.conf for firmware-upgrade persistence..."
ssh_exec '
    touch /etc/sysupgrade.conf
    awk "
        /^# BEGIN paperduck\$/ { skip=1; next }
        /^# END paperduck\$/ { skip=0; next }
        !skip { print }
    " /etc/sysupgrade.conf > /etc/sysupgrade.conf.tmp
    cat >> /etc/sysupgrade.conf.tmp
    mv -f /etc/sysupgrade.conf.tmp /etc/sysupgrade.conf
' < "$SYSUPGRADE_BLOCK"

echo "==> Enabling and starting procd service..."
ssh_exec '/etc/init.d/paperduck enable && /etc/init.d/paperduck start'

# Poll health endpoint (try direct from local host first, then fall back to checking inside the router).
HEALTH_HOST="${EFFECTIVE_BIND%:*}"
HEALTH_PORT="${EFFECTIVE_BIND##*:}"
if [ "$HEALTH_HOST" = "0.0.0.0" ]; then
    HEALTH_HOST="$SSH_HOST"
fi
HEALTH_URL="http://${HEALTH_HOST}:${HEALTH_PORT}/health"

echo "==> Verifying service health at $HEALTH_URL..."
HEALTH_OK=0
HEALTH_BODY=""
_attempt=0
while [ "$_attempt" -lt 25 ]; do
    _attempt=$((_attempt + 1))
    if command -v curl >/dev/null 2>&1; then
        if HEALTH_BODY=$(curl -fsS --connect-timeout 2 --max-time 4 "$HEALTH_URL" 2>/dev/null); then
            HEALTH_OK=1
            break
        fi
    fi
    if HEALTH_BODY=$(ssh_exec "wget -qO- -T 2 '$HEALTH_URL' 2>/dev/null || curl -fsS --max-time 2 '$HEALTH_URL' 2>/dev/null" 2>/dev/null) && [ -n "$HEALTH_BODY" ]; then
        HEALTH_OK=1
        break
    fi
    sleep 1
done

echo ""
echo "=== Router status ==="
ssh_exec "
    logread -e paperduck 2>/dev/null | tail -n 10 || true
    df -h '$INSTALL_DIR' 2>/dev/null || df -h /overlay 2>/dev/null || true
"

if [ "$HEALTH_OK" -ne 1 ]; then
    echo "Health check failed for $HEALTH_URL. Check router logs with: ssh $SSH_TARGET 'logread -e paperduck'" >&2
    exit 1
fi

echo ""
echo "Deployment complete!"
echo "  Health:       $HEALTH_URL -> $HEALTH_BODY"
echo "  Web Admin:    http://${HEALTH_HOST}:${HEALTH_PORT}"
echo "  Install Dir:  $INSTALL_DIR"
echo "  Database:     $REMOTE_DB_PATH"
if [ "$HAS_USB_HOTPLUG" -eq 1 ]; then
    echo "  Sysupgrade:   preserving env, init script, and USB hotplug hook in /etc/sysupgrade.conf"
    echo "                (binary, fonts, and database stay safely on $INSTALL_DIR across upgrades)"
elif [ "$SYSUPGRADE_PRESERVE_ALL" -eq 1 ]; then
    echo "  Sysupgrade:   preserving config, database, binary, fonts, and init script in /etc/sysupgrade.conf"
else
    echo "  Sysupgrade:   preserving config and database in /etc/sysupgrade.conf"
    echo "                (after firmware upgrade, re-run this script to restore binary & fonts)"
fi
if [ "$CREATED_NEW_ENV" -eq 1 ]; then
    echo "  Admin Token:  generated in /etc/paperduck/paperduck.env (mode 600)."
    echo "                View with: ssh -p $SSH_PORT $SSH_TARGET 'grep PAPERDUCK_ADMIN_TOKEN /etc/paperduck/paperduck.env'"
fi
