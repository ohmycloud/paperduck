# Paperduck 微信小程序 · M1

uni-app + Vue 3，依赖版本固定，并通过 package-lock.json 锁定。

## 构建

需要 Node.js 20.19+（推荐 22 LTS）和 npm。

```sh
npm ci
npm run build:mp-weixin
# 开发监听：
npm run dev:mp-weixin
```

`build:mp-weixin` 在 uni-app 编译后自动运行 WXSS 回归检查，拒绝生成包含通配选择器（如 `.row > *`）的样式。页面行布局使用显式 `.row-item` class；新增行内控件时也须加上该 class。检查仅覆盖已知兼容性问题，不能替代微信开发者工具的完整编译与真机验证。

微信开发者工具导入 `dist/build/mp-weixin`。可在 `src/manifest.json` 的 `mp-weixin.appid` 填写自己的 AppID，也可以先在工具中选测试 AppID；正式版必须用自己的主体和 AppID。

进入小程序，填入服务器**根地址**（无路径、无结尾斜杠）和管理令牌。令牌不写入 uni storage、不写入 URL；退出会清除页面中的令牌和列表。它只是 M1 局域网客户端，不提供微信登录和家庭成员账号。

支持：
- 食材添加／编辑／删除，营养分类、日期、单位、位置。
- 待办添加／编辑／完成／撤销／删除。
- 下拉刷新；服务端版本校验避免静默覆盖。
- 设备注册、一次性凭证与显示配置请使用 Web 管理页。

## 联调边界

1. 服务端配置监听 NAS 的局域网接口，手机和 NAS 在同一网络。
2. 开发工具本地调试 HTTP／IP 时，可在工具的「本地设置」临时选择不校验合法域名、TLS 版本及 HTTPS 证书。此设置**只用于开发**，不保证普通真机预览可用；真机调试还受微信版本和网络限制。
3. 正式版必须使用备案 HTTPS 域名，在微信公众平台配置 request 合法域名和有效证书。不要用跳过 TLS 校验的方式解决证书问题。
4. 项目未自动修改 `urlCheck` 为 false，不把开发工具的绕过设置带入发布配置。
5. 编译通过不等于已通过微信真机、审核或合规验证。

## 依赖安全

uni-app 上游工具链仍存在 npm audit 告警，当前编译通过不代表依赖审计通过。只在可信环境构建，不对外暴露 Node/Vite 开发服务器，正式发布前须完成升级与回归。具体记录见 [docs/security.md](../../docs/security.md)。manifest 已明确禁用 uniStatistics。

未来 M2：以微信临时 code 换服务端会话（AppSecret 仅在服务器），签发短期 JWT；以家庭角色授权替换共享管理令牌。
