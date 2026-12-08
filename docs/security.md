# 安全与依赖检查记录

## 部署边界

这是 M0/M1 家庭可信局域网版本，**不是经过安全审计的公网多租户服务**。默认 loopback、强随机管理令牌、独立设备令牌、SVG 转义和 CSP 只是基本防护，不替代 M2 的正式身份系统和公网防护。

- 请勿提交 .env、Kindle 凭证或数据库。
- 只发布 Rust 服务。Web 是静态内嵌资源，不需要运行 Node/Vite 开发服务器。
- 对外开放前配置 HTTPS、网络 ACL、反向代理限速、审计和备份。
- 小程序管理令牌仅用于 M1 试用；正式发布前改为微信登录和角色权限。
- manifest 已显式设置 uniStatistics.enable=false。不主动启用 uniCloud、uni-push、统计服务。

## npm 审计

开发环境于 2026-10-28 检查，uni-app Vue3 工具链版本为 3.0.0-5030320261023001，依赖与 npm lockfile 已固定。

一次成功的 npm audit 报告 **44 项告警（23 high / 11 moderate / 10 low）**，非破坏性 npm audit fix 后仍存在。后续再查可能因 registry 网络失败而没有报告；网络失败不代表无漏洞。

主要涉及：
- 上游固定的 Vite 5.2.8 与 esbuild 开发服务器文件访问／跨源问题。
- uni-app 携带的 Babel、PostCSS、source-map、ZIP／图片处理、WebSocket 等工具依赖。
- Vue／@vue/server-renderer 与 intlify 相关 SSR／HTML／原型污染告警。

mp-weixin 编译产物不运行 Node 开发服务器，不使用 SSR；不应因此推断所有告警都不可达或已经修复。当前仅验证 mp-weixin 构建和应用基础流程，**未审计全部构建输出的依赖可达性**。

临时措施：
1. 只在可信机器构建可信源码，不给工具链不可信 ZIP／图片／source map。
2. 不将 Vite／uni 开发端口暴露到局域网或公网；不要把依赖目录部署到 NAS 服务中。
3. 不使用 npm audit fix --force 自动降级为不兼容的旧 uni-app，或忽略 peerDependencies 升级 Vite 主版本。
4. 正式小程序发布前，需要评估上游兼容版本升级、逐项修复／覆盖并回归，或更换客户端工具链。
5. Rust Web 管理页不依赖 npm，Docker 构建也不包含 Node 和上述依赖。

复查：
```sh
cd clients/miniapp
npm ci
npm audit
```

Rust 已通过 Clippy 和回归测试，但这不是 RustSec 审计报告；后续应在 CI 增加 cargo-audit／cargo-deny 和镜像扫描。当前 Docker 镜像尚未在本机 daemon 上构建验证。
