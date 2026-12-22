# Codex-QQ-Bridge

个人 QQ 通知到本机 Codex App Server 的本地消息桥接项目。

## 目录
- `server/`：Node.js 本地消息服务，管理 `codex app-server --stdio`。
- `android/`：Android 10 原生 Kotlin QQ 通知桥接应用。
- `docs/`：API 文档和测试报告。

## 当前实现
- App Server JSON-RPC 初始化握手。
- 多轮会话和持久消息队列。
- 中断、暂停、恢复、紧急停止。
- 服务端通知、审批请求、异常恢复。
- 仅监听 `127.0.0.1`，Bearer Token 认证。
- 白名单默认拒绝策略。
- 不修改现有 Codex 配置，不读取账号凭据。

## 启动 Node.js 服务
```bash
cd server
BRIDGE_DATA_DIR="$HOME/.codex-qq-bridge" npm start
```

## 测试
```bash
cd server
npm test
```
