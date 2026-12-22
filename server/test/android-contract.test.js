import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const androidMain = join(root, "..", "android", "app", "src", "main", "java", "com", "codexqqbridge", "local");

test("Android client uses only verified local API endpoints", () => {
  const source = readFileSync(join(androidMain, "BridgeClient.kt"), "utf8");
  const required = ["/api/health", "/api/status", "/api/messages", "/api/whitelist", "/api/pause", "/api/resume", "/api/emergency-stop", "/api/emergency-stop/clear", "/api/interrupt"];
  for (const endpoint of required) assert.ok(source.includes(endpoint), `missing ${endpoint}`);
  assert.ok(source.includes("127.0.0.1"));
  assert.ok(source.includes("Authorization"));
  assert.ok(source.includes("Bearer "));
  assert.ok(source.includes("Token is not configured"));
  assert.ok(source.includes("requireAuth"));
  assert.ok(!source.includes("if (token.isEmpty())"));
  assert.ok(source.includes("retryOnConnectionFailure(false)"));
  assert.ok(source.includes('builder.method("POST", payload'));
  assert.ok(source.includes('buildRequest("/api/health", "GET", requireAuth = false)'));
  for (const endpoint of ["/api/status", "/api/messages", "/api/whitelist", "/api/pause", "/api/resume", "/api/emergency-stop", "/api/interrupt"]) {
    assert.ok(!source.includes(`buildRequest("${endpoint}",`) || source.includes(`buildRequest("${endpoint}",`) && source.includes("requireAuth = true"), endpoint);
  }
});

test("Android defaults to deny when whitelist cannot be read", () => {
  const source = readFileSync(join(androidMain, "QqNotificationListenerService.kt"), "utf8");
  assert.ok(source.includes("白名单获取失败，默认拒绝转发"));
  assert.ok(source.includes("联系人不在白名单，拒绝转发"));
  assert.ok(source.includes("any { it.contactId == parsed.sender && it.whitelisted }"));
});

test("Android does not auto-send replies without explicit confirmation path", () => {
  const service = readFileSync(join(androidMain, "QqNotificationListenerService.kt"), "utf8");
  const activity = readFileSync(join(androidMain, "MainActivity.kt"), "utf8");
  assert.ok(service.includes("sendConfirmedReply"));
  assert.ok(service.includes("isEmergencyStopped"));
  assert.ok(activity.includes("确认发送 QQ 快捷回复"));
  assert.ok(activity.includes("确认发送"));
  assert.ok(activity.includes("复制回复"));
  assert.ok(activity.includes("打开 QQ"));
  assert.ok(!service.includes("sendConfirmedReply(parsed"));
});

test("Android requires token and keeps it out of literals", () => {
  const redactor = readFileSync(join(androidMain, "Redactor.kt"), "utf8");
  const store = readFileSync(join(androidMain, "TokenStore.kt"), "utf8");
  assert.ok(redactor.includes("[REDACTED]"));
  assert.ok(store.includes("clearToken"));
  assert.ok(!/BRIDGE_TOKEN\s*=\s*"[A-Za-z0-9]{16,}/.test(store));
});
