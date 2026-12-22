#!/usr/bin/env node
import { createInterface } from "node:readline";

let nextThread = 0;
let nextTurn = 0;
let nextItem = 0;
let activeTurn = null;
const history = new Map();
let messageCounter = 0;

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function sendResponse(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function sendNotification(method, params) {
  send({ jsonrpc: "2.0", method, params });
}

const rl = createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === "initialize") {
    return sendResponse(msg.id, {
      userAgent: "codex-qq-bridge-mock/0.179.0",
      codexHome: process.cwd(),
      platformFamily: "unix",
      platformOs: "linux",
    });
  }
  if (msg.method === "initialized") return;
  if (msg.method === "thread/start") {
    const threadId = `mock-thread-${++nextThread}`;
    history.set(threadId, []);
    return sendResponse(msg.id, {
      thread: { id: threadId, model: "mock-model", cwd: msg.params?.cwd || process.cwd(), turns: [] },
      model: "mock-model",
      modelProvider: "mock",
      cwd: msg.params?.cwd || process.cwd(),
    });
  }
  if (msg.method === "thread/resume") {
    return sendResponse(msg.id, { thread: { id: msg.params?.threadId, model: "mock-model", turns: [] }, model: "mock-model" });
  }
  if (msg.method === "turn/start") {
    const threadId = msg.params?.threadId;
    const turnId = `mock-turn-${++nextTurn}`;
    activeTurn = { threadId, turnId };
    const text = msg.params?.input?.map((item) => item.text).join("") || "";
    history.get(threadId)?.push(text);
    sendResponse(msg.id, {
      turn: { id: turnId, status: "inProgress", items: [], error: null },
    });
    sendNotification("turn/started", { threadId, turn: { id: turnId, status: "inProgress" } });
    if (text.includes("[slow]")) {
      return;
    }
    if (text.includes("[approval]")) {
      send({ jsonrpc: "2.0", id: `approval-${++messageCounter}`, method: "item/commandExecution/requestApproval", params: { kind: "command", threadId, turnId, itemId: `item-${++nextItem}`, startedAtMs: Date.now(), approvalId: null, environmentId: null, command: "echo mock", cwd: process.cwd() } });
      return;
    }
    const count = history.get(threadId)?.length || 1;
    const reply = `Mock reply #${count} to: ${text}`;
    const itemId = `mock-item-${++nextItem}`;
    setTimeout(() => sendNotification("item/agentMessage/delta", { threadId, turnId, itemId, delta: reply }), 10);
    setTimeout(() => sendNotification("item/completed", {
      threadId, turnId, item: { type: "agentMessage", id: itemId, text: reply },
      completedAtMs: Date.now(),
    }), 20);
    setTimeout(() => {
      activeTurn = null;
      sendNotification("turn/completed", { threadId, turn: { id: turnId, status: "completed", items: [], error: null } });
    }, 30);
    return;
  }
  if (msg.method === "turn/interrupt") {
    const { threadId, turnId } = msg.params || {};
    sendResponse(msg.id, {});
    if (activeTurn && activeTurn.threadId === threadId && activeTurn.turnId === turnId) {
      const interrupted = activeTurn;
      activeTurn = null;
      sendNotification("turn/completed", { threadId, turn: { id: turnId, status: "interrupted", items: [], error: null } });
    }
    return;
  }
  if (msg.method === "initialized") return;
  if (msg.id !== undefined) sendError(msg.id, -32601, `Mock does not implement ${msg.method}`);
});
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));
