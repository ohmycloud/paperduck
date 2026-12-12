# 架构与实现边界

## 数据流

```text
Web / uni-app / NSH（Android、iOS、桌面）
  └─ Bearer 管理令牌 → /api/* → 输入校验 → SQLite
                                      └─ Notify → 后台预渲染
Kindle
  └─ 独立设备令牌 → /device/{id}/frame
      └─ 一致性数据快照 → 缓存命中 / blocking 渲染
          └─ Widget SVG → resvg → 16 灰阶 Floyd–Steinberg → PNG
              └─ PNG SHA-256 ETag → 200 / 304 + X-Next-Refresh-Seconds
```

这是一个模块化单体，不需要 Redis、Python sidecar 或浏览器来渲染。基础 Web 管理页和数据库迁移嵌入 Rust 二进制；NSH Web 包可通过 `PAPERDUCK_APP_DIR` 从外部目录挂载到 `/app/`。其他外部资源为数据库与字体。

`clients/app` 用 NSH 0.9.0 的同一份 TSX 提供移动、Web 和桌面界面。原生端使用用户填写的服务根地址，Web 自动选择当前 origin 并在发送令牌前校验同源；后端保持关闭跨域。窗口关闭退出、移动前台恢复、桌面睡眠唤醒和网络恢复由共享入口处理。构建、签名和部署见 [客户端指南](clients.md)。

## 数据和一致性

- 表：households、ingredients、chores、devices。所有业务查询带 `household_id='home'`；M1 仅初始化一个家庭，不伪造多租户权限。
- 食材／待办 `version` 为整数乐观锁，UPDATE/DELETE 在 SQL 的 WHERE 中校验版本；版本不符返回 409，记录不存在返回 404。
- 每份渲染快照通过 SQLite 读事务读取家庭配置、食材和待办。设备配置在路由读取设备时确定；并发改配置时，某个在途请求可能仍返回前一版本，下一次拉取收敛。
- SQLite WAL、外键、5 秒 busy timeout；单实例部署，不支持多个副本共享网络文件系统上的 SQLite。
- 500 条食材、500 条待办、8 台设备上限。超出屏幕的行显示手机查看提示，不尝试把所有内容挤进一屏。
- 食材已过期保留记录并提示；没有自动删除，也没有营养推荐。未来推荐必须排除过期食材。

## 渲染和缓存

- `Widget` 是纯展示接口，输入已获取的 Snapshot 和布局区域；I/O 与绘图分离，新增天气等模块可扩展数据快照和注册布局。
- 当前固定双列：食材、未完成待办；方向由宽高决定，不提供页面轮播／布局编辑器。
- 基于家庭时区的日期参与快照缓存 key，每分钟预渲染检查跨日变化。不同设备独立缓存，配置覆盖独立生效。
- 请求也读取当前快照验证 key，因此即使后台尚未渲染，首次拉取仍得到最新可见内容。PNG ETag 为**实际图像字节**哈希，只有像素变化才下载。
- `last_seen`、拉取时间不画入图，也不参与 key，避免心跳导致无意义刷新。
- 图像渲染放到 `spawn_blocking`，Semaphore 限制两路；缓存只有每设备一个条目。不是持久化缓存，重启会重建。
- 并发未命中可能重复渲染；老快照可能暂时覆盖缓存条目，但每次请求都校验 key，不会把不匹配的旧缓存当作新数据。高设备量时再引入按设备 single-flight 和任务队列。
- 设备数据更新与实际显示存在轮询间隔；「服务端预渲染完成」不表示「硬件已显示」。last_seen 是成功拉图／304 时间，不是显示确认。
- 当前只输出 8-bit 灰度 PNG，像素仅取 0、17、…、255 共 16 阶；不声称支持彩色屏或照片区域抖动。

## 安全

- 默认监听 loopback。管理令牌最少 32 字节，实际应使用 `openssl rand -hex 32`。M1 不是完整用户认证。
- 设备令牌由两个随机 UUID v4 组成，数据库仅存 SHA-256。设备令牌不能访问管理 API；管理令牌不能冒充设备令牌，但可以通过专用管理预览接口查看。
- 令牌摘要采用恒定时间比较。不在日志、URL、页面源码中输出令牌。设备创建响应是一次性明文，数据库泄露后无法直接还原高熵令牌。
- 撤销令牌通过删除设备实现，已在途请求仍可能完成。无设备轮换／绑定码机制，属于后续工作。
- JSON 禁止未知字段，日期／数量／尺寸校验，请求体最大 32 KiB；SVG XML 转义，Web 用户内容用 textContent，静态资源 CSP/no-store/nosniff。
- 不开启宽泛 CORS。Web 同源访问；uni-app 原生微信网络请求不依赖浏览器 CORS。
- 仍须可信 LAN／TLS 反代、网络 ACL、限速、备份。当前没有用户级审计、登录限速、分布式限流、JWT 刷新／撤销，不可直接暴露为公网 SaaS。

## 后续演进

M2 增 users/memberships/invites，JWT 校验生成 AuthContext(household_id, role)，替换当前固定 home。客户端服务层保持 REST 协议。数据库切换 PostgreSQL 需要单独迁移和连接实现，当前 SQL／migration 为 SQLite 专用，并不声称改一条 URL 即可迁移。

M3 外部数据源实现 fetch/cache/stale 语义，先存结构化数据再渲染；M4 规则推荐必须可解释并校验过敏／忌口和数量，LLM 仅补充菜谱表达；M5 新增 color profile、区域抖动和 ESP32 固件。
