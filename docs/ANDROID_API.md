# Android <-> Node.js 本机接口协议

服务地址固定为 `http://127.0.0.1:8787`，仅监听回环地址。

所有需要认证的请求必须带：

```http
Authorization: Bearer <TOKEN>
Accept: application/json
Content-Type: application/json
```

`GET /api/health` 不要求认证。

## GET /api/health
响应示例：

```json
{
  "ok": true,
  "service": "codex-qq-bridge",
  "started": true,
  "ready": true,
  "paused": false,
  "emergencyStopped": false,
  "queueLength": 0,
  "protocolVersion": "0.179.0"
}
```

## GET /api/status
需要 Bearer Token。

返回当前运行状态。

## POST /api/messages
需要 Bearer Token。

请求：

```json
{
  "contactId": "qq-alice",
  "text": "hello",
  "source": "qq",
  "autoRun": true
}
```

响应状态码：`202`，响应体含 `message`。

## GET /api/messages?contactId=...&limit=...
需要 Bearer Token。

返回指定联系人会话消息列表。

## GET /api/whitelist
需要 Bearer Token。

返回：

```json
{
  "contacts": [
    {"contactId": "qq-alice", "whitelisted": true}
  ]
}
```

## POST /api/whitelist
需要 Bearer Token。

请求：

```json
{"contactId": "qq-alice", "enabled": true}
```

## POST /api/pause
需要 Bearer Token。

## POST /api/resume
需要 Bearer Token。

## POST /api/emergency-stop
需要 Bearer Token。

请求：

```json
{"reason": "android emergency stop"}
```

## POST /api/emergency-stop/clear
需要 Bearer Token。

## POST /api/interrupt
需要 Bearer Token。

请求：

```json
{"contactId": "qq-alice"}
```

## 错误格式
统一为：

```json
{"error": "message"}
```

未认证返回 HTTP 401。
