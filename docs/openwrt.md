# OpenWrt 路由器部署指南

Paperduck 可以编译为单个静态链接的 musl 二进制（约 6.8 MB，内置 SQLite、SQL 迁移与 Web 管理页），直接运行在任意 OpenWrt 路由器上（`aarch64`、`x86_64`、`armv7`），无需 Docker 或额外运行时依赖。

## 1. 一键自动化部署（推荐）

本机准备好交叉编译环境后：

```sh
brew install zig
cargo install cargo-zigbuild
```

只需一条命令即可完成**新路由器首次安装、版本升级或 OpenWrt 固件重刷后的恢复**：

```sh
./deploy/openwrt/deploy.sh root@192.168.10.1
```

脚本会自动完成全部流程，且**完全幂等**：
1. **自动探测目标路由器**：通过 SSH 连接复用（即使未配免密，全程只需输一次密码）探测 CPU 架构（`uname -m` → 自动匹配 `aarch64` / `x86_64` / `armv7`）、LAN IP 与目标分区剩余空间。
2. **自动交叉编译**：调用 [build.sh](../deploy/openwrt/build.sh) 构建对应架构的静态 musl 包（若已有最新包可加 `--no-build` 复用）。
3. **自动处理中文字体**：
   - 升级时若路由器已有字体则自动跳过上传；
   - macOS 本机首次部署时自动调用 [extract_macos_fonts.py](../deploy/openwrt/extract_macos_fonts.py) 从 `PingFang.ttc`（75 MB）中仅提取 `PingFang SC` Regular + Semibold 两份简体字重（合计 ~25 MB），缓存于 `dist/fonts-pingfang-sc/`；
   - 也可通过 `--font /path/to/NotoSansSC` 指定任意自定义 `.ttf` / `.otf` / `.ttc` 文件或目录。
4. **安全停服与配置保护**：
   - 通过 SSH 管道原子写入二进制，不依赖路由器安装 `sftp-server` 或 `scp`；
   - 更新前自动停服避免 `Text file busy`；
   - 已有 `/etc/paperduck/paperduck.env` 与 SQLite 数据库**绝不覆盖**；首次安装时自动生成 64 位随机 `PAPERDUCK_ADMIN_TOKEN` 并绑定到路由器 LAN IP。
5. **自动注册 `sysupgrade` 持久化**：幂等更新 `/etc/sysupgrade.conf`，保护配置与数据库在 OpenWrt 固件升级时不被清空。
6. **自动启用自启与健康验收**：执行 `/etc/init.d/paperduck enable && start`，轮询 `/health` 并展示最新 `logread` 日志与磁盘余量。

### 常用部署场景

```sh
# 部署到其他 OpenWrt 路由器（例如指定外接 U 盘目录与自定义字体）
./deploy/openwrt/deploy.sh \
  --install-dir /mnt/sda1/paperduck \
  --font ~/fonts/NotoSansSC \
  root@192.168.1.1

# 自定义 SSH 端口或私钥
./deploy/openwrt/deploy.sh -p 2222 -i ~/.ssh/openwrt_key root@192.168.1.1

# 仅升级程序（不重新编译时加 --no-build），保留现有配置、数据库与字体
./deploy/openwrt/deploy.sh root@192.168.10.1

# 迁移到新路由器时导入已有 SQLite 数据库（远程已存在数据库时默认拒绝覆盖，需显式 --force-db）
./deploy/openwrt/deploy.sh --migrate-db ./paperduck-backup.sqlite root@192.168.1.1
```

## 2. OpenWrt 固件升级（`sysupgrade`）与持久化

### 默认策略（推荐，适合所有内存规格的路由器）

`deploy.sh` 默认在 `/etc/sysupgrade.conf` 中写入：

```text
# BEGIN paperduck
/etc/paperduck/paperduck.env
/opt/paperduck/data
# END paperduck
```

- 升级前建议先做一次停服一致性备份：
  ```sh
  ./deploy/openwrt/deploy.sh --backup ./paperduck-backup-$(date +%F).sqlite root@192.168.10.1
  ```
- 刷完新 OpenWrt 固件（勾选「保留配置」）后，令牌和 SQLite 数据库会自动留在路由器上；此时重新执行一次：
  ```sh
  ./deploy/openwrt/deploy.sh --no-build root@192.168.10.1
  ```
  即可在数秒内恢复二进制、字体和 `procd` 开机自启，Kindle 无需重新配对。

### 零操作跨升级保留（适合内存 ≥ 256 MB 的路由器）

如果你希望固件升级后连二进制、字体和启动项也一起自动带过（无需再跑一次 `deploy.sh`），加上 `--sysupgrade-preserve-all`：

```sh
./deploy/openwrt/deploy.sh --sysupgrade-preserve-all root@192.168.10.1
```

该选项会把 `/etc/paperduck/paperduck.env`、`/etc/init.d/paperduck`、`/etc/rc.d/S95paperduck` 以及整个安装目录写入 `/etc/sysupgrade.conf`。注意 `sysupgrade` 备份包会暂存在 `/tmp`（内存盘），若路由器 `/tmp` 小于 128 MB 脚本会给出警告。

## 3. 查看管理令牌与登录 Web

首次部署生成的管理令牌只写入路由器上的 `/etc/paperduck/paperduck.env`（权限 `600`），不会输出到脚本终端。查看方式：

```sh
ssh root@192.168.10.1 'grep PAPERDUCK_ADMIN_TOKEN /etc/paperduck/paperduck.env'
```

在局域网手机或电脑浏览器打开 `http://<ROUTER_IP>:3000` 登录：
1. 录入真实食材与待办；
2. 进入「墨水屏设备」注册 Kindle PW3（1072×1448），保存一次性显示的 `DEVICE_ID` 与 `DEVICE_TOKEN`；
3. 点击「预览」确认中文显示、粗细层级和反色警示徽章正常。

**安全提醒**：
- `PAPERDUCK_BIND` 仅绑定路由器 LAN IP，切勿在 OpenWrt 防火墙对 WAN 放行 3000 端口；
- `/etc/paperduck/paperduck.env` 权限必须为 `600`；
- 更换字体后需执行 `/etc/init.d/paperduck restart` 重建内存渲染缓存。

## 4. 连接 Kindle PW3 联调

在 Kindle PW3 上更新 `/mnt/us/paperduck/paperduck.conf`（详见 [Kindle 接入指南](kindle.md)）：

```sh
SERVER_URL='http://<ROUTER_IP>:3000'
ALLOW_HTTP=1
DEVICE_ID='<在 OpenWrt 管理页注册得到的设备 ID>'
DEVICE_TOKEN='<对应设备令牌>'
STATE_DIR='/mnt/us/paperduck/state'
FBINK='/usr/bin/fbink'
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

## 5. 仅本地交叉编译（离线打包）

如果只需要离线生成安装包手动拷贝：

```sh
./deploy/openwrt/build.sh                          # 默认 aarch64-unknown-linux-musl
./deploy/openwrt/build.sh x86_64-unknown-linux-musl
./deploy/openwrt/build.sh armv7-unknown-linux-musleabihf
```

产物位于 `dist/openwrt-<target>/`，包含静态 stripped 二进制 `paperduck`、`paperduck.init` 与 `paperduck.env.example`（若已预先构建 Native Shell Web 客户端 `clients/app/dist/web/index.html`，会自动一并打包到 `web-app/`）。

字体匹配优先级：`Noto Sans CJK SC` > `Noto Sans SC` > `Source Han Sans SC` > `PingFang SC` > `Heiti SC` > `Microsoft YaHei`。推荐在字体目录中放入 Regular + Bold/Semibold 双字重。
