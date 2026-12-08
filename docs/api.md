# REST API · v0.1

默认 http://127.0.0.1:3000。JSON UTF-8，单家庭 `home`。除 /health 和静态资源，均须 Bearer 认证。管理 API 和设备接口使用**不同令牌**，不接受 URL 查询令牌。

## 路由

| 方法 | 路径 | 描述 |
|---|---|---|
| GET | /health | 数据库存活探测 |
| GET | /api/dashboard | date、config、ingredients、chores 一致性快照 |
| GET/POST | /api/ingredients | 列出／新增食材 |
| PUT | /api/ingredients/{id} | 整体更新，body 带 version |
| DELETE | /api/ingredients/{id}?version=N | 删除，版本必填 |
| GET/POST | /api/chores | 列出／新增待办 |
| PUT | /api/chores/{id} | 整体更新，body 带 version |
| DELETE | /api/chores/{id}?version=N | 删除，版本必填 |
| GET/PUT | /api/config | 家庭显示配置，整体替换 |
| GET/POST | /api/devices | 列出／注册设备 |
| DELETE | /api/devices/{id} | 撤销设备及令牌 |
| PUT | /api/devices/{id}/config | 完整设备配置覆盖 |
| DELETE | /api/devices/{id}/config | 恢复跟随家庭默认 |
| GET | /api/devices/{id}/frame | 管理令牌预览，不计入 last_seen |
| GET | /device/{id}/frame | **设备令牌**拉图，成功的 200/304 更新 last_seen |

所有 /api 路径必须带 `Authorization: Bearer <PAPERDUCK_ADMIN_TOKEN>`。本版不提供微信登录、JWT 或第三方公开注册。

## 快速调用

```sh
export BASE=http://127.0.0.1:3000
# 从你自己的配置读取，避免将真实令牌写入命令历史
export ADMIN_TOKEN="$PAPERDUCK_ADMIN_TOKEN"

curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"鸡蛋","category":"protein","quantity":6,"unit":"个","purchased_on":"2026-10-28","expires_on":"2026-11-04","location":"冷藏"}' \
  "$BASE/api/ingredients"

curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"清理冰箱","assignee":"大家","due_on":"2026-10-29"}' \
  "$BASE/api/chores"

curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"客厅 Kindle","width":1072,"height":1448}' \
  "$BASE/api/devices"
```

注册设备返回 `201`：

```json
{"id":"uuid","token":"一次性明文设备令牌","frame_path":"/device/uuid/frame"}
```

设备列表不返回明文令牌或摘要。config_override 在列表中是 **null 或 JSON 字符串**（持久化完整覆盖配置），last_seen 为 UTC RFC3339 或 null。

## 食材字段

```json
{
  "name": "鸡蛋",
  "category": "protein",
  "quantity": 6,
  "unit": "个",
  "purchased_on": "2026-10-28",
  "expires_on": "2026-11-04",
  "location": "冷藏",
  "version": 1
}
```

- POST 不需要 version；PUT 必须带当前 version，成功后加 1。
- 分类：grain / protein / vegetable / fruit / dairy / oil / other。
- 数量有限且 0 < quantity ≤ 1000000；不解释单位换算，也不推算营养克数。
- 名称最多 40 字、单位 8 字、位置 20 字；非空且无控制字符。
- 日期使用严格 YYYY-MM-DD（2000–2100），到期日不能早于购入日。

待办字段：title（≤60 字）、assignee（≤20 字）、due_on、completed（默认 false）、version（PUT 必需）。PUT 是完整替换，不是 PATCH；未带 completed 会使用 false，因此客户端编辑时应携带原值。

显示配置：`{"title":"家的日常","refresh_seconds":900,"expiring_days":3}`。标题 ≤32 字，间隔 60–86400 秒，临期天数 0–14。配置暂不提供版本校验，最后写入生效。

设备：name（≤40 字）、width／height（每边 480–2000、总像素 ≤300 万、长宽比不超过 2:1）。只支持 gray16，横竖方向以宽高表达，无自动旋转参数。业务列表按到期／截止时间排序；最多 500 条食材、500 条待办、8 台设备。

新增食材／待办返回 `201 {"id":"uuid","version":1}`；修改返回新 version；删除成功返回 204。

## 墨水屏拉图协议

```sh
curl -D headers.txt -o frame.png \
  -H "Authorization: Bearer $DEVICE_TOKEN" \
  "$BASE/device/$DEVICE_ID/frame"

# 再次请求（仅将实际成功显示的图像 ETag 回传）
curl -D headers.txt -o next.png \
  -H "Authorization: Bearer $DEVICE_TOKEN" \
  -H 'If-None-Match: "先前的ETag"' \
  "$BASE/device/$DEVICE_ID/frame"
```

200：
- Content-Type: image/png
- ETag: "PNG字节SHA-256"
- X-Next-Refresh-Seconds: 900
- body 为 8-bit 灰度 PNG，只包含 16 个灰度等级。

304：无 body，同样有 ETag 与 X-Next-Refresh-Seconds。支持 If-None-Match 的列表、弱校验标签和 *。使用响应头而非给 PNG 拼 JSON，字段语义对应 AGENTS.md 的 next_refresh_seconds。

last_seen 是服务器成功响应的时间，**不是硬件成功显示的确认**。管理预览不更新它。不要把响应内容、PNG 哈希相同等同于真机刷屏成功。

## 错误

业务错误：
```json
{"error":{"code":"version_conflict","message":"记录已被修改，请刷新后重试"}}
```

400 参数校验失败，401 令牌无效，404 管理记录不存在，409 乐观锁冲突，413 请求体超过 32 KiB，500 内部错误（详细信息仅日志）。不存在设备的拉图返回 401，不泄露注册状态。axum 提取器的 JSON 语法／类型错误可能返回 400/422 文本，不承诺所有框架错误都是上述 JSON 格式。
