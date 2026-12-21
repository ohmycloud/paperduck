# Kindle PW3 接入与真机验收

## 前提

设备已合法越狱、可以 SSH、有支持该型号的 curl／FBInk。项目不提供越狱包，也不能根据型号推断当前固件可越狱。PW3 面板常用分辨率为 1072×1448，请以本机 framebuffer 为准。

## 安装

1. 在 Web 注册设备，只保存**设备令牌**，不要把家庭管理令牌放进 Kindle。
2. 将 `devices/kindle/paperduck.sh` 与 `paperduck.conf.example` 复制到 `/mnt/us/paperduck/`。
3. 将后者改名为 `paperduck.conf`，填写服务地址、设备 ID、设备令牌、FBInk 路径。配置文件由 shell source 执行，只能使用可信本地文件。
4. 设置权限，首次前台执行：

```sh
cd /mnt/us/paperduck
chmod 700 paperduck.sh
chmod 600 paperduck.conf
./paperduck.sh --once
```

确认屏幕内容正确，再运行 `./paperduck.sh`。可接入自己的 KUAL 扩展／监督进程；项目不自动修改系统启动项和 powerd。不要同时启动多个实例。断电导致 stale lock 时，确认进程已退出再删除 `state/lock`。

HTTPS 需要有效的系统 CA 证书／时钟；脚本不会使用 curl -k。确实只在可信局域网使用 HTTP 时，显式设置 `ALLOW_HTTP=1`。

## 行为

- 带 Authorization: Bearer 和上次成功显示的 ETag 拉图。
- 200 先检查 PNG 签名，再调用 FBInk；显示成功才保存图片、ETag 和刷新计数。
- 304 不写 framebuffer，但读取 `X-Next-Refresh-Seconds`。
- 网络／HTTP／FBInk 错误保留旧图；下次重试。认证错误只写 stderr，不删除可读的旧图。
- 首次显示，以及每 N 次**实际显示新图**时尝试闪屏全刷：`fbink -c -f -g file=...`。其他时候 `fbink -g file=...`。**须以本机 fbink --help 核实参数**，CLI 版本和面板波形可能不同。
- 默认 900 秒轮询，下次间隔来自服务端（60–86400 秒）；是拉取间隔，不保证恰好在到期点刷新。
- 错误时使用上次有效间隔，不做高频无限重试。
- 已保存成功 ETag 的图片如果需重新显示（重启／回到阅读器后再启动），可手动删除 `state/etag` 强制下次 200。默认不会为了 304 自动重绘，以节约电池。
- 设备本地状态在 USB 可见分区不等于机密存储；控制设备物理访问。配置权限在某些 FAT 挂载下不能提供 Unix 级保护。

## 休眠与省电

默认 `SLEEP_MODE=sleep`，通过分片长轮询 `/device/{id}/wait` 等待服务端刷新间隔（默认 900 秒）：收到 Web/App 的「⚡ 立即刷新墨水屏」指令时可在 1–2 秒内唤醒并强制刷屏；断网或旧服务端自动回退普通 `sleep`。**注意该模式不是低功耗深度休眠方案**。

### 专用看板模式（去除「休眠中」弹窗与顶部状态栏）

Kindle 默认闲置约 10 分钟后会由 `powerd` 进入休眠，在屏幕下方弹出「休眠中」方框并断开 Wi-Fi；原生界面 `framework` / `pillow` 也会在时钟或电量变化时覆盖重绘顶部状态栏。

在 PW3（固件 `5.16.2.1.1` 实测）中，`framework` 与 `pillow` 均绑定在 `lab126_gui` 上，而 `wifid` 绑定在 `lab126` 上。开启 `KIOSK_MODE=1` 后，脚本启动时会自动执行：

```sh
lipc-set-prop com.lab126.powerd preventScreenSaver 1
# 若配置了 FRONTLIGHT_LEVEL（如 0），同时设置阅读灯亮度
stop lab126_gui 2>/dev/null || stop framework 2>/dev/null || true
```

这样会彻底去除顶部状态栏与「休眠中」弹窗，同时保持 Wi-Fi、SSH 与即时刷新在线，且不修改永久系统分区。推荐通过脚本一键启用与恢复：

```sh
# 启用专用看板模式（可选加 --frontlight 0 关闭前光省电）
./scripts/setup-kindle.sh --enable-kiosk --kindle root@<KINDLE_IP>

# 随时恢复正常看书界面与自动休眠（或直接长按电源键重启 Kindle）
./scripts/setup-kindle.sh --restore-ui --kindle root@<KINDLE_IP>
```

> 保持 Wi-Fi 长连会增加待机耗电，建议关闭背光（`--frontlight 0`）或接电源摆放。

### 深度休眠（实验性）

明确验证 RTC、固件电源管理、唤醒后 Wi-Fi 恢复后，才设置 `SLEEP_MODE=rtcwake`。此模式尝试 `rtcwake -m mem -s N`，失败时回退普通 sleep。不能保证各 Kindle 固件支持标准 rtcwake；可能需要型号专用电源控制与 Wi-Fi 重连，需在真机完善。

不要直接禁用系统电源管理或在无人看守的设备上首次测试 suspend。

## 验收

1. 首次 200 的宽高、中文、边距、方向均正确。
2. 连续不修改数据时为 304，屏幕不闪。
3. 手机新增食材、完成待办后，下次拉取内容变化。
4. 未完成逾期待办和已过期食材有明确文字提示。
5. 拔网线／断 Wi-Fi 后保留旧屏，恢复网络后继续更新。
6. 删除设备后凭证不可再用；重新注册并更新配置可恢复。
7. 至少跨一天验证日期／临期变化；检查家庭时区。
8. 比较全刷间隔 6／12／24 次的残影与电量，不预设续航承诺。
