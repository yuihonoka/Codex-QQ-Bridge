# Phase 4 安全审查报告

## 范围
审查对象：
- `server/`：Node.js 本地桥接服务
- `android/`：Android Kotlin 客户端
- `docs/`：现有协议与测试文档

本轮未安装 SDK/JDK/Gradle，未连接真实 QQ，未修改现有 Node.js API。

## 审查结论
整体架构满足本地回环、Bearer Token、确认后回复、白名单默认拒绝的基本安全要求。审查中发现 5 项需要修复或明确限制的问题，已做源码级修复：

1. Android 应用原先允许全局明文 HTTP：已改为 `usesCleartextTraffic=false`，并通过 `network_security_config.xml` 只允许 `127.0.0.1` 和 `localhost`。
2. Android 客户端原先没有阻止非本机 baseUrl：已在 `BridgeClient` 增加 loopback 校验。
3. Token 日志保护原先未把实际 Token 作为参数传给脱敏器：已让 `TokenStore.appendLog()` 使用实际 Token 调用 `Redactor.scrub()`，并增加清除 Token 入口。
4. 去重键原先使用 `hashCode()`：存在碰撞导致不同消息被误删的风险。已改为包含包名、通知 key、时间、发送者和完整正文的字符串键。
5. 紧急停止路径原先主要检查服务端状态：已增加 Android 本地紧急停止检查，覆盖通知接收、白名单查询后、消息转发前、回复等待和快捷回复发送前。

## 逐项检查

### 1. 接口路径、HTTP 方法和 JSON 字段
与 Node.js 源码核对一致：

| Android 调用 | 服务端真实路由 | 方法 | 主要字段 |
|---|---|---|---|
| 健康检查 | `/api/health` | GET | `ok`, `started`, `ready`, `paused`, `emergencyStopped`, `queueLength` |
| 状态 | `/api/status` | GET | 同上 |
| 转发消息 | `/api/messages` | POST | `contactId`, `text`, `source`, `autoRun` |
| 消息列表 | `/api/messages?contactId=&limit=` | GET | `messages[]` |
| 获取白名单 | `/api/whitelist` | GET | `contacts[]` |
| 更新白名单 | `/api/whitelist` | POST | `contactId`, `enabled` |
| 暂停 | `/api/pause` | POST | `{}` |
| 恢复 | `/api/resume` | POST | `{}` |
| 紧急停止 | `/api/emergency-stop` | POST | `reason` |
| 解除紧急停止 | `/api/emergency-stop/clear` | POST | `{}` |
| 中断任务 | `/api/interrupt` | POST | `contactId` |

认证协议一致：`Authorization: Bearer <TOKEN>`。

说明：`/api/whitelist` 的 GET 是上一阶段为 Android 端补充的只读接口，现有路由行为未改变。

### 2. Bearer Token 保存、读取和脱敏
- Token 不硬编码在 Kotlin、XML、Gradle 或服务端源码中。
- 服务端使用 `BRIDGE_TOKEN` 或随机 32 字节十六进制 Token，并写入 `bridge.token`（0600）。
- Android 端使用手动粘贴方式输入 Token，不读取 PRoot 私有目录。
- Android 使用应用私有 `SharedPreferences` 保存 Token，并提供“清除 Token”按钮。
- 日志写入前调用 `Redactor.scrub(line, token)`，会清除实际 Token、Bearer 值和常见 `token=`/`password=` 字段。
- 界面上的 Token 输入框使用 `textPassword`，避免明文展示。
- 当前 Android Token 存储未使用 Android Keystore/EncryptedSharedPreferences；这是未引入额外加密组件的取舍。若设备启用了应用数据备份，本应用已设置 `allowBackup=false` 降低导出风险。

### 3. 手动粘贴 Token
已验证流程：
1. 用户在 PRoot 中查看服务生成的 `bridge.token`；
2. 在 Android 应用中手动粘贴；
3. 应用保存到自身私有存储；
4. 应用不依赖 Android App 直接读取 PRoot 私有目录。

### 4. 紧急停止
- 服务端：`emergencyStopped=true` 会阻止入队和自动运行，新的转发请求返回错误。
- Android 本地：通知进入时、白名单请求后、发送消息前、等待回复中、发送快捷回复前均检查紧急停止状态。
- 紧急停止后，本地快捷回复还会额外返回失败，不调用 `RemoteInput`。
- 仍需真机验证：已进入系统发送流程的异步回调是否可能继续完成，以及 QQ 侧对已提交回复的处理。

### 5. 白名单默认拒绝
- `GET /api/whitelist` 失败时直接拒绝转发。
- 返回空数组时拒绝转发。
- 联系人必须精确匹配 `contactId` 且 `whitelisted == true` 才允许发送。
- 服务端同样执行白名单检查，形成双重保护。

### 6. 重复通知过滤
- 去重键包含：包名、通知 key、postTime、发送者、完整正文。
- 默认 TTL 15 秒，最多保留 256 条。
- 不依赖 `hashCode()`，降低哈希碰撞导致不同消息被误删的风险。
- 待真机验证：QQ 是否会对同一消息更新通知 key 或 postTime，从而产生重复事件。

### 7. RemoteInput 确认
- 只有通知中存在 `RemoteInput` 且用户主动点击“确认发送”时，才调用 `sendConfirmedReply()`。
- `ReplyActionReceiver` 不执行后台自动回复。
- 不存在后台自动发送路径。
- 未找到匹配的待确认回复或通知不再携带 RemoteInput 时，不发送。

### 8. Android 10 权限、Manifest、网络安全和后台限制
- `minSdk 29`、`targetSdk 35`，兼容 Android 10。
- 已声明 `INTERNET`、`POST_NOTIFICATIONS`。
- `NotificationListenerService` 使用 `BIND_NOTIFICATION_LISTENER_SERVICE` 权限，必须由用户在系统设置手动授权。
- `usesCleartextTraffic=false`，仅允许 `127.0.0.1`/`localhost` 明文回环。
- 未使用 Shizuku，不需要 Root。
- Android 10 后台限制：华为 EMUI 可能限制后台 Service/网络，真机需要将应用加入电池优化白名单或允许后台运行；本轮未自动修改系统设置。

### 9. Android 与 PRoot 本机网络访问
- Android 端只连接 `http://127.0.0.1:8787`。
- 当前 Linux 环境已验证 Node.js 可在 `127.0.0.1` 启动并接受本机连接。
- 尚未在 Android 真机上验证 Android App 访问 PRoot 进程端口的实际可达性；这是下一阶段真机重点验证项。

### 10. 硬编码 Token、敏感日志、未确认自动回复
- 源码扫描未发现硬编码 Token 或 API Key。
- 日志使用 `Redactor`，不记录完整 Token；消息正文仅截断预览。
- 未发现后台自动发送快捷回复的代码路径。
- 当前未读取或输出任何账号凭据。

## 发现的问题及修复记录
| 问题 | 风险 | 修复 |
|---|---|---|
| 全局允许明文 HTTP | 可能向任意明文地址发请求 | Manifest 改为禁止明文，仅允许回环地址 |
| BridgeClient 未限制 baseUrl | 配置错误可能连接非本机 | 增加 loopback 校验 |
| Token 脱敏未传实际 token | Token 意外进入日志时无法保证清除 | 传入实际 Token 并保留正则脱敏 |
| 去重使用 hashCode | 哈希碰撞可能误删不同消息 | 改用完整字段拼接键 |
| 紧急停止仅依赖远端 | 远端状态不同步时仍可能本地转发 | 增加 Android 本地紧急停止检查 |

## 服务端与 Android 接口对照表
见上表；`server/test/android-contract.test.js` 已加入接口和关键安全约束的源码级回归检查。

## Android 构建前检查清单
- [ ] 确认本机已安装 JDK 17。
- [ ] 确认已安装 Android SDK（API 35 build-tools 及 platform 35）。
- [ ] 确认已安装兼容 Gradle 8.9 或可生成 Wrapper。
- [ ] 执行 `./gradlew testDebugUnitTest`。
- [ ] 执行 `./gradlew assembleDebug`。
- [ ] 安装 APK 后手动授权通知监听。
- [ ] 启动 PRoot Node.js 服务并确认 `127.0.0.1:8787` 可监听。
- [ ] 将测试联系人加入白名单。
- [ ] 在真机验证 QQ 通知解析、去重、RemoteInput、紧急停止和日志脱敏。

## 真机测试步骤
1. 在 PRoot 启动服务并获取本地 Token。
2. 安装 APK，打开应用，手动粘贴 Token 并保存。
3. 点击“授权通知监听”，在系统中确认授权。
4. 将测试 QQ 联系人加入白名单。
5. 从另一账号发送普通 QQ 消息，确认应用转发、白名单过滤和日志脱敏。
6. 连续发送两条不同消息，确认均被转发；重复通知被过滤。
7. 发送触发 Codex 回复的消息，确认不会自动发送。
8. 对支持 RemoteInput 的通知点击“确认发送”，验证快捷回复；对不支持的通知验证复制和打开 QQ。
9. 点击暂停/恢复，确认队列和转发行为。
10. 点击紧急停止，再发送 QQ 消息，确认不再转发且快捷回复被阻止。
11. 断开 Node.js 服务后重试，确认错误提示和恢复后的重新连接。

## 尚未实际验证
- 当前环境无 JDK/Gradle/Android SDK，Kotlin 单元测试和 APK 构建尚未执行。
- 无连接中的 ADB 设备，未做真机验证。
- QQ 实际通知包名、通知字段和 RemoteInput 行为尚未验证。
- Android ↔ PRoot 的 127.0.0.1 互通尚未在真机验证。
- 未连接真实 QQ，未调用任何账号凭据。
