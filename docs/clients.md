# Android、iOS、Web 与桌面客户端

`clients/app` 使用 Native Shell（NSH）0.9.0，共享界面、状态、校验与 REST API。Android、iOS、macOS、Windows、Linux 使用系统原生控件，Web 使用 DOM 与 WASM。微信小程序仍由 `clients/miniapp` 提供。

当前各端提供相同的 MVP 功能：连接家庭服务、食材增删改查、临期提示、待办增删改查与完成状态、版本冲突提示。设备注册和家庭／设备显示设置仍在服务根地址的管理页操作。共享代码不代表已经通过所有真机验收。

## 工具链

macOS／Linux：

```sh
curl -fsSL https://nsh.dev/install.sh -o /tmp/install-nsh.sh
NSH_VERSION=v0.9.0 sh /tmp/install-nsh.sh
nsh --version
```

Windows PowerShell：

```powershell
$env:NSH_VERSION = "v0.9.0"
irm https://nsh.dev/install.ps1 | iex
```

从旧版升级：0.7／0.8 的 CLI 使用 `nsh update stable`；0.9 起使用 `nsh upgrade stable`。0.9 的 `nsh update` 更新项目模块依赖，不再升级 CLI。若旧版自更新后命令失效，重新运行上面的官方安装程序。项目用 `nsh.json` 的 `=0.9.0` 固定工具链，避免 CI 与本机使用不同 API；后续升级时一起修改该约束和 CI 版本。

所有命令在仓库根目录执行，无需 Node、npm 或自行安装 WASM 工具。NSH 自动下载目标运行时，生成 `clients/app/.nsh/` 的类型声明。打包时可能使用 Cargo 构建精简运行时；不具备相应构建环境时可回退到官方预编译运行时，产物较大。

```sh
nsh check clients/app
nsh test clients/app
```

测试覆盖六个平台模式的食材／待办操作、Android 返回取消、后台恢复、桌面唤醒、网络恢复及 Web 同源连接。这些默认是无界面模拟测试；原生输入法、权限提示、键盘遮挡仍需设备测试。

也可用系统宿主执行对应平台的编辑流程测试（iOS 会启动模拟器）：

```sh
nsh test clients/app --target macos --filter "flow works as macos"
nsh test clients/app --target ios --filter "flow works as ios"
# Android 设备或模拟器连接后：
nsh test clients/app --target android --filter "flow works as android"
```

## 启动与打包

| 平台 | 开发命令 | 打包命令 | 本机要求／产物 |
|---|---|---|---|
| Android | `nsh run clients/app --target android` | `nsh package clients/app --target android --out clients/app/dist/android` | Android SDK、JDK、设备或模拟器；`Paperduck.apk` |
| iOS | `nsh run clients/app --target ios` | `nsh package clients/app --target ios-simulator --out clients/app/dist/ios-simulator` | Mac + Xcode + iOS Simulator；`Paperduck.app` |
| Web | `nsh run clients/app --target web` | `nsh package clients/app --target web --out clients/app/dist/web` | 现代浏览器；`Paperduck/` 静态站点 |
| macOS | `nsh run clients/app --target macos` | `nsh package clients/app --target macos --out clients/app/dist/macos` | Mac；`Paperduck.app` |
| Windows | `nsh run clients/app --target windows` | `nsh package clients/app --target windows --out clients/app/dist/windows` | Windows；目录与 ZIP |
| Linux | `nsh run clients/app --target linux` | `nsh package clients/app --target linux --out clients/app/dist/linux` | GTK 4.14+；目录与 tar.gz |

桌面包必须在各自操作系统构建。Linux（Ubuntu 24.04）准备 `libgtk-4-dev libadwaita-1-dev libssl-dev pkg-config`。原生支持范围以 [NSH 平台说明](https://nsh.dev/docs/platforms/) 为准：iOS 15+、Android 8/API 26+、macOS 14+、Windows 10 1809+。Web 要求 Safari 16.4+、Chrome/Edge 97+ 或 Firefox 108+，所以 iOS 15 使用原生 App。

### Android

安装 Android Studio 的 SDK Command-line Tools，设置 `ANDROID_HOME`，使用 JDK 17 或更新版本：

```sh
sdkmanager "platforms;android-35" "build-tools;35.0.0" "platform-tools"
sdkmanager --licenses
nsh package clients/app --target android --out clients/app/dist/android
adb install -r clients/app/dist/android/Paperduck.apk
```

默认 APK 支持 arm64-v8a 和 armeabi-v7a；x86_64 模拟器可加 `--abi x86_64`。开发连接通过 USB/ADB；家庭服务必须能由设备访问。Android 模拟器访问主机可用 `http://10.0.2.2:3000`，真机填写 NAS 的局域网地址。配置启用 `usesCleartextTraffic` 支持本地 HTTP，并禁用应用数据备份。

默认 APK 使用调试密钥，便于安装测试。正式发行时传 `--keystore release.jks --key-alias upload`，密码通过 `NSH_KEYSTORE_PASSWORD` 环境变量提供；Google Play 使用 `--format aab`。密钥与证书不提交仓库。

### iOS 与 macOS

iOS 模拟器不需要开发者证书，可用 `nsh package … --target ios-simulator --run` 安装启动。真机和 App Store 包使用：

```sh
nsh package clients/app --target ios --out clients/app/dist/ios \
  --sign "Apple Development: Your Name (TEAMID)" --profile App.mobileprovision
```

Bundle ID 为 `dev.paperduck.app`，应与自己的 profile 匹配；正式分发使用相应 Distribution 身份。macOS 默认 ad hoc 签名，本机运行可用；对外分发需要自己的 Developer ID 和公证。

iOS／macOS 的 Info.plist 声明局域网访问用途，并用 `NSAllowsLocalNetworking` 支持 NAS 的本地 HTTP。首次访问需允许局域网权限；拒绝后在系统设置中重新开启。服务端要监听局域网网卡，不能只绑定 `127.0.0.1`。桌面窗口关闭后应用退出，内存中的令牌随进程结束清除。

## Web 同源部署

Web 自动填入当前网站的 origin，连接前拒绝其他 origin，管理令牌仅发送到本站 `/api`。它优先使用当前网站地址，不采用其他设备记住的 NAS 地址。无需打开 CORS，服务端 CSP 也只允许同源网络请求。原生端可自行填写 NAS 或云服务地址。

```sh
nsh package clients/app --target web --out clients/app/dist/web
PAPERDUCK_APP_DIR=clients/app/dist/web/Paperduck cargo run --locked
```

打开 `http://127.0.0.1:3000/app/`，只需输入管理令牌。`/` 继续提供完整设备管理页。NSH 的 `web.base` 固定为 `/app/`；服务端支持 `.br`/`.gz`、WASM MIME 类型、哈希资源长期缓存与 HTML／manifest 重新验证。Web 开发服务器仅用于界面预览；接入真实 API 时使用上面的同源打包部署，或让自己的反向代理同时代理 `/api` 与 `/app/`。

Docker／NAS：先在开发机生成 Web 包并复制到 NAS 的对应目录，再启动覆盖配置：

```sh
docker compose -f compose.yaml -f compose.clients.yaml up -d --build
```

覆盖配置把 `clients/app/dist/web/Paperduck` 只读挂载到容器；构建目录不存在时直接失败。`PAPERDUCK_HOST_BIND` 设为 NAS 的局域网 IP 后，手机可从同一个地址访问 `/app/`。更换 Web 包后刷新页面即可；原生包需重新安装。

管理令牌始终只在当前运行内存中。只有服务地址会写入 Storage，退出、刷新页面或关闭应用后需要重新输入令牌；Web 页面不缓存 API 数据供离线编辑。前台恢复、网络恢复、桌面唤醒时重新拉取数据，避免显示其他成员修改前的内容。

## CI 与验收

[NSH clients 工作流](../.github/workflows/clients.yml) 固定 0.9.0，在对应宿主构建 Web、Android、iOS Simulator、macOS、Windows、Linux，并上传独立产物。Web job 运行共享类型检查和模拟测试；CI 的 Android 包使用调试签名，iOS 产物仅供模拟器。签名发行和商店上传不在此流程内。

合并前应检查 CI 产物；发布前在实际设备完成：连接 NAS → 添加／编辑食材 → 修改日期和营养分类 → 完成／删除待办 → 返回键取消 → 键盘弹出时滚动保存 → 切换后台与断网恢复。桌面还需检查窗口缩放、系统关闭与中文输入；Web 在手机和桌面浏览器检查 `/app/` 加载和无 CSP 错误。

2026-12-12 本地验证：NSH 类型检查与 26 项模拟测试通过，macOS 原生宿主和 iOS 模拟器编辑流程通过；Web 在 390px／1280px 浏览器连接真实后端，完成食材分类／日期编辑及待办操作，无 CSP 错误。已生成 Web、macOS、iOS Simulator 和 Android APK（arm64-v8a、armeabi-v7a）；iOS 模拟器与 Android 使用官方预编译运行时回退。Windows／Linux 构建已配置到 CI，远程工作流尚未执行，Android 真机与签名发行尚未验收。
