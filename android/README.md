# Codex-QQ-Bridge Android 客户端

## 目标
Android 10（API 29）原生 Kotlin 应用，通过用户主动授权的 `NotificationListenerService` 接收 QQ 通知，并把允许访问的通知文本转发到本机 PRoot 内的 Node.js 服务 `http://127.0.0.1:8787`。

## 已实现的模块
- `QqNotificationListenerService`：监听 QQ 通知、过滤非 QQ 通知、去重、读取通知标题和正文。
- `QqNotificationParser`：识别 QQ 包名，提取发送者和消息文本，检查 `RemoteInput`。
- `BridgeClient`：使用 OkHttp 请求本机 Node.js 服务，使用 `Authorization: Bearer <TOKEN>`。
- `TokenStore`：保存用户输入的 Token 和脱敏后的本地日志。
- `Redactor`：清理 Bearer、token、password、cookie 等敏感字符串。
- `MessageDeduplicator`：短时间内的重复通知过滤。
- `MainActivity`：Token 配置、通知授权入口、白名单管理、暂停/恢复、中断、紧急停止、日志显示。
- `QqNotificationListenerService` 的回复确认流程：发现 `RemoteInput` 时只弹出确认界面，用户主动确认后才调用快捷回复；不支持时提供复制和手动打开 QQ。

## 构建环境
当前手机环境未安装：
- JDK
- Gradle
- Android SDK

因此本次没有生成 APK，且没有安装大型 SDK 或修改系统环境。

## 后续构建步骤
在具备 Android SDK 的环境中：

```bash
cd Codex-QQ-Bridge/android
# 先生成 Gradle Wrapper 或安装兼容的 Gradle 8.9
gradle wrapper
./gradlew testDebugUnitTest
./gradlew assembleDebug
```

构建目标：
- `compileSdk 35`
- `minSdk 29`
- `targetSdk 35`
- Kotlin 2.0.21
- Android Gradle Plugin 8.7.3

## 真机使用步骤
1. 在 PRoot 内启动 Node.js 服务：
   ```bash
   cd Codex-QQ-Bridge/server
   BRIDGE_DATA_DIR="$HOME/.codex-qq-bridge" npm start
   ```
2. 读取服务生成的 Token 文件 `$BRIDGE_DATA_DIR/bridge.token`，不要在其他设备或日志中暴露。
3. 安装 APK 后进入应用，在 Token 输入框中粘贴 Token 并保存。
4. 点击“授权通知监听”，在系统设置中手动允许 Codex QQ Bridge 读取通知。
5. 在应用中把需要转发的 QQ 联系人加入白名单。
6. 当 QQ 通知到达时，应用会先向 Node.js 查询白名单；白名单为空、获取失败或联系人不在白名单时默认拒绝转发。
7. 当 Codex 生成回复后：
   - 通知包含 `RemoteInput`：应用弹出确认框，只有点击“确认发送”才会调用快捷回复。
   - 不支持 `RemoteInput`：应用提供复制回复和手动打开 QQ。
8. 需要停止时使用“暂停”或“紧急停止”；紧急停止后本地监听器会拒绝转发和快捷回复。

## 注意
- 仅允许使用 `127.0.0.1`，不连接公网。
- 应用不读取 QQ 密码、Cookie、Token，不逆向 QQ 私有协议，不绕过账号安全验证。
- 界面默认需要用户主动确认发送快捷回复。
- `MainActivity` 中默认服务端口为 8787，可在 `BridgeClient` 中统一修改。
- 当前 Android 端尚未经过真机编译和 QQ 通知实测，详见 `docs/ANDROID_TEST_REPORT.md`。
