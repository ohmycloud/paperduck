# OpenWrt 路由器部署指南

Paperduck 可以编译为单个静态链接的 musl 二进制（约 6.8 MB，内置 SQLite、SQL 迁移与 Web 管理页），直接运行在 OpenWrt 路由器上，无需 Docker 或额外运行时依赖。

## 1. 确认路由器架构与剩余空间

在路由器上执行：

```sh
uname -m
df -h / /opt /mnt 2>/dev/null || df -h
```

架构与编译目标对照：

| `uname -m` | 目标三元组 |
|---|---|
| `aarch64` | `aarch64-unknown-linux-musl`（默认） |
| `x86_64` | `x86_64-unknown-linux-musl` |
| `armv7l` | `armv7-unknown-linux-musleabihf` |

建议预留至少 30 MB 可用空间（二进制 ~7 MB + 简体中文字体 10–20 MB + SQLite 数据）。如果路由器内置闪存紧张，建议将数据与字体放到外接 U 盘（如 `/mnt/sda1/paperduck`）。

## 2. 本机静态交叉编译

本机需要安装 `zig`、`cargo-zigbuild` 和对应 Rust musl target：

```sh
brew install zig
cargo install cargo-zigbuild
```

执行打包脚本（默认构建 `aarch64-unknown-linux-musl`）：

```sh
./deploy/openwrt/build.sh
# 若路由器为 x86_64：
./deploy/openwrt/build.sh x86_64-unknown-linux-musl
```

脚本会：
- 优先使用当前 `rustup` 工具链编译 Rust 代码，并通过 `cargo-zigbuild`（`zig cc`）交叉编译内置 SQLite；
- 使用 Rust 自带的 `rust-lld` 完成最终静态链接，兼容 Zig 0.17+；
- 将产物打包到 `dist/openwrt-<target>/`，包含：
  - `paperduck`（静态 stripped 可执行文件）
  - `paperduck.init`（OpenWrt `procd` 启动脚本）
  - `paperduck.env.example`（生产环境变量模板）
  - 若已预先构建 Native Shell Web 客户端（`clients/app/dist/web/index.html`），会自动一并复制到 `web-app/`。

## 3. 准备中文字体

OpenWrt 通常不自带中文字体，必须提供字体文件（否则墨水屏 PNG 中的中文会显示为空白）。

服务端按以下家族名优先级匹配字体，且支持 `PAPERDUCK_FONT` 指向**目录**或单个字体文件：
- `Noto Sans CJK SC`
- `Noto Sans SC`
- `Source Han Sans SC`
- `PingFang SC`
- `Heiti SC`
- `Microsoft YaHei`

推荐在 `/opt/paperduck/fonts/` 中放入 **Regular + Bold** 两份简体字重（如 `NotoSansSC-Regular.ttf` 和 `NotoSansSC-Bold.ttf`，或 `SourceHanSansSC-Regular.otf` + `SourceHanSansSC-Bold.otf`），让标题、状态徽章与正文的粗细层级清晰分明。

> macOS 本地自带的 `/System/Library/Fonts/PingFang.ttc` 也可用于局域网自用验证（含多字重），但注意字体版权仅限个人设备本地使用，不要公开发布。

## 4. 上传到 OpenWrt 并配置 procd 自启

将 `<ROUTER_IP>` 替换为你的 OpenWrt 局域网 IP（例如 `192.168.1.1`），先在路由器创建目录：

```sh
ssh root@<ROUTER_IP> 'mkdir -p /opt/paperduck/data /opt/paperduck/fonts /etc/paperduck'
```

上传打包产物与字体（以 `aarch64` 为例）：

```sh
scp dist/openwrt-aarch64-unknown-linux-musl/paperduck root@<ROUTER_IP>:/opt/paperduck/paperduck
scp dist/openwrt-aarch64-unknown-linux-musl/paperduck.init root@<ROUTER_IP>:/etc/init.d/paperduck
scp dist/openwrt-aarch64-unknown-linux-musl/paperduck.env.example root@<ROUTER_IP>:/etc/paperduck/paperduck.env
# 上传你准备好的中文字体到 /opt/paperduck/fonts/
scp /path/to/NotoSansSC-Regular.ttf /path/to/NotoSansSC-Bold.ttf root@<ROUTER_IP>:/opt/paperduck/fonts/
```

（可选）如需迁移本机已有数据库，先停止本机服务，再拷贝 `data/paperduck.sqlite`（若存在 `-wal` / `-shm` 请一并拷贝，或先做 `sqlite3 data/paperduck.sqlite "PRAGMA wal_checkpoint(TRUNCATE);"` 后仅拷贝主文件）：

```sh
scp data/paperduck.sqlite root@<ROUTER_IP>:/opt/paperduck/data/paperduck.sqlite
```

在本机生成强随机管理令牌：

```sh
openssl rand -hex 32
```

SSH 登录路由器，编辑 `/etc/paperduck/paperduck.env`（设置 `PAPERDUCK_BIND` 为路由器 LAN IP，例如 `192.168.1.1:3000`，填入刚生成的 `PAPERDUCK_ADMIN_TOKEN`），然后设置权限并启用服务：

```sh
ssh root@<ROUTER_IP>
chmod 755 /opt/paperduck/paperduck /etc/init.d/paperduck
chmod 600 /etc/paperduck/paperduck.env
vi /etc/paperduck/paperduck.env

/etc/init.d/paperduck enable
/etc/init.d/paperduck start
```

## 5. 验证服务与安全检查

在路由器或局域网主机验证：

```sh
# 1. 健康检查
curl -fsS http://<ROUTER_IP>:3000/healthz

# 2. 查看 procd 日志（确认无字体缺失警告）
ssh root@<ROUTER_IP> 'logread -e paperduck | tail -n 30'
```

打开手机或电脑浏览器访问 `http://<ROUTER_IP>:3000`，使用 `PAPERDUCK_ADMIN_TOKEN` 登录：
1. 检查食材与待办列表；
2. 进入「墨水屏设备」注册 Kindle PW3（1072×1448），保存一次性显示的 `DEVICE_ID` 与 `DEVICE_TOKEN`；
3. 点击「预览」确认中文显示、粗细层级和反色警示徽章正常。

**安全提醒**：
- `PAPERDUCK_BIND` 仅绑定路由器 LAN IP，切勿在 OpenWrt 防火墙对 WAN 放行 3000 端口；
- `/etc/paperduck/paperduck.env` 权限必须为 `600`；
- 更换字体后需执行 `/etc/init.d/paperduck restart` 重建内存渲染缓存。

## 6. 连接 Kindle PW3 联调

在 Kindle PW3 上更新 `/mnt/us/paperduck/paperduck.conf`（参考 [Kindle 接入指南](kindle.md)）：

```sh
SERVER_URL='http://<ROUTER_IP>:3000'
ALLOW_HTTP=1
DEVICE_ID='<在 OpenWrt 管理页注册得到的设备 ID>'
DEVICE_TOKEN='<对应设备令牌>'
STATE_DIR='/mnt/us/paperduck/state'
FBINK='/mnt/us/extensions/FBInk/bin/fbink'
INTERVAL=900
FULL_REFRESH_EVERY=12
SLEEP_MODE=sleep
```

如之前连过旧服务端，先清理旧的 ETag 缓存，再前台单次拉取验收：

```sh
ssh root@<KINDLE_IP>
cd /mnt/us/paperduck
rm -f state/etag
./paperduck.sh --once
```

确认 Kindle 屏幕清晰显示最新排版后，再连续执行一次 `./paperduck.sh --once` 确认返回 304 不闪屏，随后启动后台常驻轮询。

## 7. 升级与备份

```sh
# 备份（先停服保证 SQLite WAL 一致）
ssh root@<ROUTER_IP> '/etc/init.d/paperduck stop'
scp root@<ROUTER_IP>:/opt/paperduck/data/paperduck.sqlite ./paperduck-backup-$(date +%F).sqlite

# 升级二进制并重启
scp dist/openwrt-aarch64-unknown-linux-musl/paperduck root@<ROUTER_IP>:/opt/paperduck/paperduck
ssh root@<ROUTER_IP> 'chmod 755 /opt/paperduck/paperduck && /etc/init.d/paperduck start'
```
