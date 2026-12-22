import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startMockBridge, cleanupBridge, api, waitFor, allowContact } from "./helpers.js";

test("health endpoint and bearer authentication", async () => {
  const ctx = await startMockBridge();
  try {
    const health = await api(ctx.base, "/api/health", { token: null });
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    const denied = await api(ctx.base, "/api/status", { token: "wrong" });
    assert.equal(denied.status, 401);
    const allowed = await api(ctx.base, "/api/status");
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.paused, false);
  } finally {
    await cleanupBridge(ctx);
  }
});

test("mock QQ flow: send message, receive Codex reply, multi-turn context", async () => {
  const ctx = await startMockBridge();
  try {
    await allowContact(ctx.base, "qq-alice");
    const first = await api(ctx.base, "/api/messages", {
      method: "POST",
      body: { contactId: "qq-alice", text: "hello one" },
    });
    assert.equal(first.status, 202);
    const firstId = first.body.message.id;
    await waitFor(async () => {
      const list = await api(ctx.base, "/api/messages?contactId=qq-alice");
      const msg = list.body.messages.find((item) => item.id === firstId);
      return msg?.status === "answered" ? msg : null;
    });
    const second = await api(ctx.base, "/api/messages", {
      method: "POST",
      body: { contactId: "qq-alice", text: "hello two" },
    });
    const secondId = second.body.message.id;
    await waitFor(async () => {
      const list = await api(ctx.base, "/api/messages?contactId=qq-alice");
      const msg = list.body.messages.find((item) => item.id === secondId);
      return msg?.status === "answered" ? msg : null;
    });
    const list = await api(ctx.base, "/api/messages?contactId=qq-alice");
    const incoming = list.body.messages.filter((item) => item.direction === "incoming");
    const outgoing = list.body.messages.filter((item) => item.direction === "outgoing");
    assert.equal(incoming.length, 2);
    assert.equal(outgoing.length, 2);
    assert.match(outgoing[0].text, /Mock reply #1/);
    assert.match(outgoing[1].text, /Mock reply #2/);
    assert.equal(outgoing[0].status, "pending_confirmation");
  } finally {
    await cleanupBridge(ctx);
  }
});

test("queue and pause/resume", async () => {
  const ctx = await startMockBridge();
  try {
    await allowContact(ctx.base, "qq-queue");
    const paused = await api(ctx.base, "/api/pause", { method: "POST" });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.paused, true);
    const message = await api(ctx.base, "/api/messages", {
      method: "POST",
      body: { contactId: "qq-queue", text: "queued message" },
    });
    assert.equal(message.status, 202);
    const before = await api(ctx.base, "/api/status");
    assert.equal(before.body.queueLength, 1);
    const resumed = await api(ctx.base, "/api/resume", { method: "POST" });
    assert.equal(resumed.body.paused, false);
    await waitFor(async () => {
      const list = await api(ctx.base, "/api/messages?contactId=qq-queue");
      return list.body.messages.some((item) => item.id === message.body.message.id && item.reply);
    });
  } finally {
    await cleanupBridge(ctx);
  }
});

test("interrupt active slow turn", async () => {
  const ctx = await startMockBridge();
  try {
    await allowContact(ctx.base, "qq-slow");
    const sent = await api(ctx.base, "/api/messages", {
      method: "POST",
      body: { contactId: "qq-slow", text: "[slow] wait" },
    });
    await waitFor(async () => {
      const status = await api(ctx.base, "/api/status");
      return status.body.activeTurns.length > 0;
    });
    const interrupted = await api(ctx.base, "/api/interrupt", {
      method: "POST",
      body: { contactId: "qq-slow" },
    });
    assert.equal(interrupted.status, 200);
    assert.ok(interrupted.body.turnId);
    await waitFor(async () => {
      const list = await api(ctx.base, "/api/messages?contactId=qq-slow");
      const msg = list.body.messages.find((item) => item.id === sent.body.message.id);
      return msg?.status === "interrupted";
    });
  } finally {
    await cleanupBridge(ctx);
  }
});

test("GET /api/whitelist returns persisted whitelist entries", async () => {
  const ctx = await startMockBridge();
  try {
    const empty = await api(ctx.base, "/api/whitelist");
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.contacts, []);
    await allowContact(ctx.base, "qq-whitelist");
    const listed = await api(ctx.base, "/api/whitelist");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.contacts, [{ contactId: "qq-whitelist", whitelisted: true }]);
  } finally {
    await cleanupBridge(ctx);
  }
});

test("whitelist blocks non-whitelisted contacts and allows whitelisted ones", async () => {
  const ctx = await startMockBridge();
  try {
    const blocked = await api(ctx.base, "/api/messages", {
      method: "POST",
      body: { contactId: "qq-blocked", text: "should not pass" },
    });
    assert.equal(blocked.status, 500);
    await allowContact(ctx.base, "qq-blocked");
    const allowed = await api(ctx.base, "/api/messages", {
      method: "POST",
      body: { contactId: "qq-blocked", text: "now allowed" },
    });
    assert.equal(allowed.status, 202);
  } finally {
    await cleanupBridge(ctx);
  }
});

test("emergency stop rejects new messages and can be cleared", async () => {
  const ctx = await startMockBridge();
  try {
    await allowContact(ctx.base, "qq-test");
    const stop = await api(ctx.base, "/api/emergency-stop", {
      method: "POST",
      body: { reason: "test stop" },
    });
    assert.equal(stop.status, 200);
    assert.equal(stop.body.emergencyStopped, true);
    const rejected = await api(ctx.base, "/api/messages", {
      method: "POST",
      body: { contactId: "qq-test", text: "blocked" },
    });
    assert.equal(rejected.status, 500);
    const clear = await api(ctx.base, "/api/emergency-stop/clear", { method: "POST" });
    assert.equal(clear.body.emergencyStopped, false);
  } finally {
    await cleanupBridge(ctx);
  }
});

test("approval request is surfaced as pending approval", async () => {
  const ctx = await startMockBridge();
  try {
    await allowContact(ctx.base, "qq-approval");
    await api(ctx.base, "/api/messages", {
      method: "POST",
      body: { contactId: "qq-approval", text: "[approval] need permission" },
    });
    const pending = await waitFor(async () => {
      const list = await api(ctx.base, "/api/approvals");
      return list.body.approvals.length > 0 ? list.body.approvals[0] : null;
    });
    assert.equal(pending.method, "item/commandExecution/requestApproval");
    const resolved = await api(ctx.base, "/api/approvals/resolve", {
      method: "POST",
      body: { id: pending.id, decision: "decline" },
    });
    assert.equal(resolved.status, 200);
  } finally {
    await cleanupBridge(ctx);
  }
});

test("invalid JSON and missing body fields return errors", async () => {
  const ctx = await startMockBridge();
  try {
    const missing = await api(ctx.base, "/api/messages", { method: "POST", body: {} });
    assert.equal(missing.status, 500);
    const missingContact = await api(ctx.base, "/api/whitelist", { method: "POST", body: {} });
    assert.equal(missingContact.status, 400);
  } finally {
    await cleanupBridge(ctx);
  }
});
