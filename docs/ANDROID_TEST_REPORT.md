# Android 阶段测试报告

更新时间：2026-12-22

## 环境
- 系统：Arch Linux ARM / Android 10 手机环境
- JDK：未安装
- Gradle：未安装
- Android SDK：未安装
- Kotlin 编译器：未安装
- ADB：已安装，但当前没有连接设备
- Node.js：26.15.1
- Python：3.14.10

## 一、已实际执行并通过的测试

### Node.js 服务端测试
执行命令：

```bash
cd Codex-QQ-Bridge/server
npm test
```

实际结果：13 项全部通过。

其中包含 4 项 Android 源码契约检查：
- Android 客户端只使用已核实的本地 API 路径。
- Android 在无法读取白名单或白名单为空时默认拒绝。
- Android 不存在未经用户确认的自动回复路径。
- Android 未硬编码 Token，并保留日志脱敏。

其余 9 项为 Node.js 服务行为测试：
- Bearer Token 认证与健康检查。
- 模拟 QQ 消息转发和多轮回复。
- 队列、暂停与恢复。
- 活动任务中断。
- `GET /api/whitelist`。
- 白名单默认拒绝与放行。
- 紧急停止及解除。
- 审批请求。
- 错误请求处理。

### 静态与协议检查
已实际执行：
- 服务端与 Android API 路径对照。
- XML 文件解析检查（Manifest、布局、网络安全配置）。
- Android 源码敏感信息扫描，未发现硬编码 Token 或 API Key。
- Kotlin 文件括号平衡和基本结构检查。
- Node.js `node --check` 语法检查。

### 空 Token 请求逻辑的源码级验证
已通过 Node.js 契约测试确认 `BridgeClient.kt` 包含以下约束：
- 受保护接口在 Token 为空或空白时返回 `Token is not configured`。
- 请求构建阶段拒绝空 Token，不调用网络执行。
- GET 与 POST 方法由统一构建器决定，不再由空 Token 分支强制改成 GET。
- `GET /api/health` 是唯一明确标记 `requireAuth = false` 的健康检查接口。
- HTTP 重试配置为 `retryOnConnectionFailure(false)`，401 返回后不会循环重试。

## 二、仅编写但尚未执行的测试

以下 Kotlin/Android 单元测试已写入源码，但由于当前环境缺少 JDK、Gradle、Android SDK 和 Kotlin 编译器，尚未执行：

- `BridgeClientTest`：
  - 空 Token GET 返回认证配置错误，请求次数为 0。
  - 空 Token POST 返回认证配置错误，请求次数为 0。
  - `/api/health` 空 Token 允许请求且不发送 Authorization。
  - 有效 Token POST 保持 POST、JSON 请求体、Content-Type 和 Bearer 头。
  - 有效 Token GET 保持 GET 和 Bearer 头。
  - 401 不进入重试循环。
- `NotificationLogicTest`：
  - QQ 包名识别。
  - 重复通知去重。
  - Token / Bearer / password 脱敏。
  - 消息预览截断。
- `BridgeProtocolTest`：
  - 消息请求字段与 Node.js 服务一致。
  - 白名单响应结构解析。
  - 状态响应结构解析。
  - 未知审批结果默认拒绝。

执行前提：
- 安装 JDK 17。
- 准备 Gradle 8.9 或兼容的 Android Gradle Plugin 构建环境。
- 安装 Android SDK API 35 和 build-tools。

## 三、仍需真机验证的项目

- Huawei Android 10 上 `NotificationListenerService` 的授权与后台存活行为。
- QQ 实际包名、通知标题、通知正文和 `RemoteInput` 暴露情况。
- QQ 快捷回复经过确认后是否能成功发送。
- Android App 与 PRoot 内 Node.js 服务之间的 `127.0.0.1:8787` 真实连通性。
- 锁屏、息屏、电池优化和华为后台限制下的稳定性。
- 紧急停止后 QQ 通知、转发、等待回复和快捷回复的真实行为。
- 实际设备上 Token 保存、清除和脱敏显示。

## 执行状态说明
本轮没有安装 SDK、Gradle、JDK，没有连接真实 QQ，也没有生成 APK。服务端测试和静态检查为实际执行结果；Android/Kotlin 单元测试仅为已编写、尚未执行。
