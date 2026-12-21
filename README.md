# Paperduck · 家的日常

一个把墨水屏当作「哑终端」的家庭看板：手机修改食材和待办，Rust 服务端生成 PNG，Kindle 定时拉取。先在 OpenWrt／NAS／树莓派的可信局域网使用，再迁移云服务器。

## 产品预览

![Paperduck 桌面端 Web 管理台](docs/images/web-desktop.png)

<table>
  <tr>
    <td align="center" width="54%">
      <img src="docs/images/kindle-frame.png" alt="Kindle PW3 16 阶灰阶墨水屏画帧" width="380" />
      <br />
      <sub><b>Kindle PW3 墨水屏画帧</b>（1072×1448 · 服务端渲染 16 阶灰阶）</sub>
    </td>
    <td align="center" width="46%">
      <img src="docs/images/web-mobile.png" alt="手机端 Web 管理页" width="290" />
      <br />
      <sub><b>手机端管理页</b>（响应式局域网 Web）</sub>
    </td>
  </tr>
</table>

## 当前范围

本次实现 **M0/M1 的软件闭环**，并提前提供设备配置继承、乐观锁等后续基础设施：

- axum REST API + sqlx／SQLite 自动迁移，单家庭持久化。
- 食材新增／编辑／移除、营养分类、购入／到期日期、存放位置、临期和过期提醒。
- 家庭待办新增／编辑／完成／撤销／删除，负责人和截止日期。
- 响应式 Web 管理页（编译进二进制），手机浏览器即可操作。
- uni-app 微信小程序源码，可编译为 mp-weixin；连接方式为局域网管理令牌。
- Native Shell 0.9.0 共享客户端：Android、iOS、Web、macOS、Windows、Linux 的食材／待办管理、后台恢复与网络恢复；[运行、打包和部署](docs/clients.md)。
- Kindle PW3 profile（1072×1448）及横竖屏尺寸，SVG → resvg → Floyd–Steinberg 16 灰阶 PNG。
- 设备独立令牌（数据库仅存 SHA-256），撤销设备后失效；独立配置／恢复跟随家庭。
- 数据变更触发后台预渲染，每分钟检查日期变化；首次请求可按需渲染；每台设备仅保留一份内存缓存，最多两路并行渲染。
- 设备接口 ETag／304、下次拉取间隔；Kindle 脚本失败保留旧画面。
- Rust API／渲染测试、Python Kindle 协议测试、Docker 配置。

**尚未完成**：Kindle 真机残影／唤醒／电池验收、微信真机与正式发布、微信登录／JWT／成员角色、多家庭、完整黄历、天气行情、营养推荐、彩色屏、相册与宠物，以及跨平台客户端的全量真机验收和签名发行。详见 [里程碑](docs/milestones.md)。

## 1. 本地运行

需要 Rust **1.89+**（建议当前 stable）、C 编译器（构建 SQLite），以及中文字体。

```sh
cp .env.example .env
openssl rand -hex 32
# 将输出填入 .env 的 PAPERDUCK_ADMIN_TOKEN，然后：
cargo run --locked
```

打开 **http://127.0.0.1:3000**，输入同一个管理令牌。数据库自动创建于 `data/paperduck.sqlite`；初始库存为空，不自动插入示例数据。

令牌由你设置，服务不输出令牌，也不把管理令牌放入网页源码／URL／浏览器存储。Web 连接状态仅保存在当前页面内存中。

### 中文字体

- Debian／Ubuntu：`sudo apt-get install fonts-noto-cjk`。
- macOS：自动尝试 PingFang SC／Heiti SC。
- 自定义：设置 `PAPERDUCK_FONT=/absolute/path/font.ttf`（亦支持 TTC／OTF），字体家族推荐 Noto Sans CJK SC／Noto Sans SC／Source Han Sans SC。
- Docker 镜像已经安装 Noto CJK。没有中文字体时会警告，**PNG 中的中文可能为空白**。
- 字体属于运行环境资源；更换字体后重启服务，使位图缓存重新生成。没有在仓库中分发第三方字体。

### 手机／Kindle 访问 NAS

将 `.env` 的 `PAPERDUCK_BIND` 改成 `0.0.0.0:3000`，然后访问 `http://NAS局域网IP:3000`。在防火墙仅放行家庭网段，不要做公网端口转发。公网部署必须使用 HTTPS 反向代理和访问限速。

## 2. 使用流程

1. 在 Web 的「食材管理」「家庭待办」录入实际数据。
2. 在「墨水屏设备」注册 Kindle PW3，宽高默认 1072×1448。
3. **立即保存一次性显示的设备 ID／设备令牌**。设备令牌只能拉取自己的画面，不能管理家庭。
4. 点击「预览」，检查字体、临期标记、待办和裁切效果。
5. 按 [Kindle 接入](docs/kindle.md) 放置脚本和配置，先用 `--once` 测试。
6. 修改食材后，下一次设备拉取得到新画面；画面未变则返回 304，不触发刷屏。

食材／待办修改和删除必须携带当前 `version`。多个客户端编辑同一版本时，后一个收到 409，而不是静默覆盖。显示配置目前为整体替换、最后写入生效。

过期判断为「到期日早于家庭今日日期」。到期当天显示今日到期；日期提醒不等于食品安全保证。

## 3. 微信小程序

源码在 [clients/miniapp](clients/miniapp/README.md)，使用 uni-app + Vue 3。首版提供食材与待办 CRUD；设备注册和显示配置使用 Web。

```sh
cd clients/miniapp
npm ci
npm run build:mp-weixin
```

微信开发者工具导入 `dist/build/mp-weixin`，使用自己的 AppID。局域网调试与正式发布的 HTTPS／备案要求见该目录 README。**当前不是微信登录，也不能直接作为公开多用户产品发布。**

## 4. NAS／树莓派／OpenWrt 部署

- **OpenWrt 路由器（推荐无 Docker 轻量部署）**：支持静态交叉编译单个 ~6.8 MB musl 二进制 + `procd` 开机自启，详见 [OpenWrt 部署指南](docs/openwrt.md)。
- **NAS／树莓派 Docker 部署**：

```sh
cp .env.example .env
# 设置强随机 PAPERDUCK_ADMIN_TOKEN。
# 如需局域网访问，在 .env 添加 PAPERDUCK_HOST_BIND=192.168.1.10（替换为 NAS 的 IP）
docker compose up -d --build
docker compose logs -f
```

默认只将服务发布到宿主机 127.0.0.1。镜像以 UID/GID 10001 运行，持久化在命名卷 `paperduck-data`，支持 Docker 原生平台构建（包括 ARM64）。Docker 的构建和真机部署仍需在目标机器验证。

备份：先 `docker compose stop`，再备份整个数据卷（包含 SQLite／WAL／SHM），最后启动。非 Docker 可停服后备份 `data/`。运行中备份请用 SQLite online backup，不要只复制主数据库文件。升级前先备份，迁移为向前执行，不提供自动降级。

## 5. 测试与检查

```sh
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
python3 -m unittest discover -s tests -p 'test_*.py' -v
sh -n devices/kindle/paperduck.sh
node --check web/app.js
nsh check clients/app
nsh test clients/app
cd clients/miniapp && npm ci && npm run build:mp-weixin
```

Rust 测试覆盖认证隔离、参数校验、SQLite 重连持久化、CRUD／409、PNG 尺寸和灰阶、ETag／304、内容变更、设备撤销、配置继承、静态资源和请求体上限。Python 使用本地 HTTP 服务和假 FBInk，验证下载／304／失败保留旧图，不代表硬件验收。

## 项目结构

```text
src/
  api.rs       路由、管理/设备认证、CRUD、设备拉图协议
  models.rs    数据模型与输入校验
  state.rs     数据快照、缓存、后台预渲染
  render.rs    Widget 接口、SVG 布局、灰阶量化与 PNG
  error.rs     HTTP 错误格式
  main.rs      配置、启动与优雅退出
migrations/    SQLite schema（预留 household_id）
web/           内嵌手机友好管理页，无 JS 构建步骤
clients/miniapp/ uni-app 微信小程序
clients/app/   NSH 0.9.0 跨平台客户端（Android/iOS/Web/桌面）
deploy/openwrt/ OpenWrt 静态交叉编译脚本、procd 启动脚本与配置模板
devices/kindle/ BusyBox shell + curl + FBInk
scripts/       一键图标渲染、全端客户端打包安装、OpenWrt 部署与 Kindle 运维脚本
tests/         API / 渲染 / 设备协议回归
docs/          API、架构、硬件接入与里程碑
```

小程序上游构建工具链仍有已知 npm 安全告警，正式发布前需处理；详见 [安全与依赖记录](docs/security.md)。GitHub Actions 配置已包含后端检查和小程序编译，但远程 CI 尚未运行。

进一步阅读：[自动化脚本](scripts/README.md) · [架构与边界](docs/architecture.md) · [OpenWrt 部署](docs/openwrt.md) · [客户端](docs/clients.md) · [API](docs/api.md) · [Kindle](docs/kindle.md) · [Milestone](docs/milestones.md)。
