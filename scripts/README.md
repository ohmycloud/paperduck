# Paperduck 自动化脚本（`scripts/`）

统一收拢应用图标渲染、多端客户端打包安装、OpenWrt/ImmortalWrt 路由器部署以及 Kindle PW3 安装与运维脚本。所有脚本均在仓库根目录执行，均支持 `--help` 查看完整参数。

## 脚本一览

| 脚本 | 用途 |
|---|---|
| [render-icon.sh](render-icon.sh) | 从 `clients/app/assets/icon.svg` 渲染 1024×1024 `icon.png` |
| [package-clients.sh](package-clients.sh) | 检查、测试并打包 macOS / Android / iOS / Linux / Windows / Web 客户端，支持安装与拉取 CI 包 |
| [deploy-openwrt.sh](deploy-openwrt.sh) | 交叉编译并部署/升级/备份 Paperduck 到 OpenWrt（支持内置闪存与外接 U 盘） |
| [setup-kindle.sh](setup-kindle.sh) | Kindle PW3 自动发现 IP、设备注册、脚本与配置部署、双轮验收、常驻拉起与即时刷新测试 |

---

## 1. 应用图标渲染与全端客户端打包安装

```sh
# 仅重新从 SVG 渲染 1024x1024 PNG 图标
./scripts/render-icon.sh

# 在 macOS 上执行测试并打包全部本地目标（macOS + Android + iOS 真机/模拟器 + Web）
./scripts/package-clients.sh

# 修改 icon.svg 后重新渲染图标、打包本地各端，并从最新 GitHub Actions CI 拉取 Linux 与 Windows 包
./scripts/package-clients.sh --render-icon --fetch-ci

# 打包并直接安装 macOS 到 /Applications/、安装 Android APK 到已连接手机
./scripts/package-clients.sh --targets macos,android --install-macos --install-android

# 仅打包 Linux（在 Ubuntu/Linux 宿主执行）
./scripts/package-clients.sh --targets linux
```

产物输出在 `clients/app/dist/` 下：
- `macos/Paperduck.app`
- `windows/Paperduck.zip`（由 CI 或 Windows 宿主产出）
- `linux/Paperduck.tar.gz`（由 CI 或 Linux 宿主产出）
- `android/Paperduck.apk`（`arm64-v8a` + `armeabi-v7a`）
- `ios/Paperduck.app`（未签名；传入 `--ios-sign` 与 `--ios-profile` 可生成已签名 `.ipa`）
- `ios-simulator/Paperduck.app`
- `web/Paperduck`

---

## 2. OpenWrt / ImmortalWrt 服务端部署、升级与备份

```sh
# 首次部署或幂等升级到路由器内置闪存 (/opt/paperduck)
./scripts/deploy-openwrt.sh root@192.168.10.1

# 部署或升级到外接 U 盘 (/mnt/sda1/paperduck)，自动配置开机挂载等待 + block hotplug + sysupgrade 零操作恢复
./scripts/deploy-openwrt.sh --install-dir /mnt/sda1/paperduck root@192.168.1.1

# 部署前先跑全套 Rust/JS/Shell 检查与测试
./scripts/deploy-openwrt.sh --check --install-dir /mnt/sda1/paperduck root@192.168.1.1

# 固件升级前做一次停服一致性 SQLite 备份
./scripts/deploy-openwrt.sh --backup ./paperduck-backup-$(date +%F).sqlite root@192.168.1.1

# 仅离线交叉编译静态 musl 包（不连路由器）
./scripts/deploy-openwrt.sh --build-only aarch64-unknown-linux-musl
```

---

## 3. Kindle PW3 安装、切换服务端与运维

```sh
# 首次安装或切换 Kindle 到指定 OpenWrt 路由器（自动注册设备 + 双轮 200/304 验收 + setsid 后台常驻）
./scripts/setup-kindle.sh --router root@192.168.1.1 --kindle root@192.168.1.109

# 省略 --kindle 时自动从路由器 /tmp/dhcp.leases 发现 Kindle IP
./scripts/setup-kindle.sh --router root@192.168.1.1

# 仅升级 Kindle 上的 paperduck.sh（保留原 paperduck.conf）并重启常驻进程
./scripts/setup-kindle.sh --upgrade-script --kindle root@192.168.1.109

# 启用专用看板模式（禁止「休眠中」弹窗 + 停止顶部状态栏，可选 --frontlight 0 关背光省电）
./scripts/setup-kindle.sh --enable-kiosk --kindle root@192.168.1.109
./scripts/setup-kindle.sh --enable-kiosk --frontlight 0 --kindle root@192.168.1.109

# 随时恢复 Kindle 正常看书界面与自动休眠（或长按电源键重启）
./scripts/setup-kindle.sh --restore-ui --kindle root@192.168.1.109

# 端到端测试「⚡ 立即刷新墨水屏」（验证 3 秒内唤醒 Kindle 刷新）
./scripts/setup-kindle.sh --refresh-test --router root@192.168.1.1 --kindle root@192.168.1.109

# 查看运行状态 / 停止 / 启动常驻进程
./scripts/setup-kindle.sh --status --kindle root@192.168.1.109
./scripts/setup-kindle.sh --stop --kindle root@192.168.1.109
./scripts/setup-kindle.sh --start --kindle root@192.168.1.109
```

> 默认自动使用 `~/.ssh/kindle_pw3` 私钥（存在时），也可通过 `-i /path/to/key` 指定。
