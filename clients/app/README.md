# Paperduck 跨平台客户端

使用 Native Shell **0.9.0**，一份 TSX 支持 Android、iOS、Web、macOS、Windows、Linux。当前提供食材和家庭待办的增删改查；设备与显示设置使用服务端的 Web 管理页。

在仓库根目录运行：

```sh
nsh check clients/app
nsh test clients/app
nsh run clients/app --target macos
# 或 --target ios / android / web / windows / linux
```

安装工具链、各平台打包、同源 Web 部署、移动端连接和签名方式见 [客户端指南](../../docs/clients.md)。生成文件位于 `.nsh/` 和 `dist/`，均不提交。
