import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { AppServerClient } from "./app-server-client.js";
import { JsonStore, createId } from "./store.js";
import {
  CLIENT_REQUEST,
  SERVER_NOTIFICATION,
  SERVER_REQUEST,
  BOOLEAN_APPROVAL_METHODS,
  makeTextInput,
  extractAgentText,
} from "./protocol.js";
import { FileLogger, redactError } from "./logger.js";

function conversationKey(contactId) {
  return String(contactId || "default").trim() || "default";
}

export class BridgeService {
  constructor(options = {}) {
    this.options = options;
    this.dataDir = resolve(options.dataDir || "./data");
    mkdirSync(this.dataDir, { recursive: true });
    this.logger = options.logger || new FileLogger(join(this.dataDir, "logs", "bridge.log"), { echo: false });
    this.store = new JsonStore(join(this.dataDir, "state.json"));
    this.client = options.client || new AppServerClient({
      command: options.codexCommand || "codex",
      args: options.codexArgs || ["app-server", "--stdio"],
      cwd: options.codexCwd || process.cwd(),
      env: options.codexEnv || process.env,
      logger: this.logger,
      requestTimeoutMs: options.requestTimeoutMs || 30000,
      approvalHandler: (method, params, requestId) => this.handleApprovalRequest(method, params, requestId),
    });
    this.running = null;
    this.activeTurns = new Map();
    this.pendingApprovals = new Map();
    this.started = false;
    this.events = [];
    this.boundNotification = (message) => this.handleNotification(message);
    this.boundUnexpectedExit = () => this.handleUnexpectedExit();
    this.client.on("notification", this.boundNotification);
    this.client.on("unexpected-exit", this.boundUnexpectedExit);
  }

  async start() {
    if (this.started) return;
    await this.client.start();
    this.started = true;
    this.logger.info("bridge service started", { dataDir: this.dataDir });
    if (!this.store.state.paused && !this.store.state.emergencyStopped) this.kickQueue();
  }

  async stop() {
    this.started = false;
    await this.client.stop();
    this.logger.info("bridge service stopped");
  }

  ensureReady() {
    if (this.store.state.emergencyStopped) throw new Error("Emergency stop is active");
    if (!this.started) throw new Error("Bridge service is not started");
  }

  status() {
    return {
      started: this.started,
      ready: this.client.ready,
      paused: this.store.state.paused,
      emergencyStopped: this.store.state.emergencyStopped,
      queueLength: this.store.state.queue.length,
      queuedMessageIds: [...this.store.state.queue],
      activeTurns: [...this.activeTurns.entries()].map(([threadId, turnId]) => ({ threadId, turnId })),
      pendingApprovals: [...this.pendingApprovals.values()].map((item) => ({
        id: item.id,
        method: item.method,
        threadId: item.params?.threadId || item.params?.conversationId || null,
        turnId: item.params?.turnId || null,
        createdAt: item.createdAt,
      })),
      protocolVersion: "0.179.0",
    };
  }

  pause() {
    this.store.state.paused = true;
    this.store.save();
    this.logger.info("bridge paused");
    return this.status();
  }

  resume() {
    if (this.store.state.emergencyStopped) throw new Error("Emergency stop must be cleared before resume");
    this.store.state.paused = false;
    this.store.save();
    this.logger.info("bridge resumed");
    this.kickQueue();
    return this.status();
  }

  emergencyStop(reason = "manual emergency stop") {
    this.store.state.emergencyStopped = true;
    this.store.state.paused = true;
    this.store.save();
    for (const [threadId, turnId] of this.activeTurns) {
      this.client.request(CLIENT_REQUEST.turnInterrupt, { threadId, turnId }).catch((error) => {
        this.logger.warn("turn interrupt during emergency stop failed", { threadId, turnId, error: redactError(error) });
      });
    }
    this.logger.warn("emergency stop activated", { reason });
    return this.status();
  }

  clearEmergencyStop() {
    this.store.state.emergencyStopped = false;
    this.store.save();
    this.logger.info("emergency stop cleared");
    return this.status();
  }

  setWhitelist(contactId, enabled) {
    const key = conversationKey(contactId);
    const conv = this.store.getConversation(key) || this.newConversation(key);
    conv.whitelisted = Boolean(enabled);
    conv.updatedAt = new Date().toISOString();
    this.store.setConversation(key, conv);
    return conv;
  }

  isAllowed(contactId) {
    const conv = this.store.getConversation(conversationKey(contactId));
    return Boolean(conv?.whitelisted);
  }

  newConversation(contactId) {
    return {
      contactId: conversationKey(contactId),
      threadId: null,
      whitelisted: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  async getOrCreateThread(contactId) {
    const key = conversationKey(contactId);
    const existing = this.store.getConversation(key);
    if (existing?.threadId) return existing.threadId;
    const conv = existing || this.newConversation(key);
    const response = await this.client.request(CLIENT_REQUEST.threadStart, {
      cwd: this.options.codexCwd || process.cwd(),
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
      ephemeral: false,
    });
    conv.threadId = response.thread.id;
    conv.model = response.model;
    conv.updatedAt = new Date().toISOString();
    this.store.setConversation(key, conv);
    this.logger.info("thread created", { contactId: key, threadId: conv.threadId, model: conv.model });
    return conv.threadId;
  }

  async enqueueMessage({ contactId, text, source = "qq", autoRun = true }) {
    this.ensureReady();
    if (!this.isAllowed(contactId)) throw new Error(`Contact is not whitelisted: ${contactId}`);
    if (!text || !String(text).trim()) throw new Error("Message text is required");
    const key = conversationKey(contactId);
    const message = {
      id: createId("msg"),
      conversationKey: key,
      contactId: key,
      source,
      direction: "incoming",
      text: String(text),
      status: "queued",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      reply: null,
    };
    this.store.createMessage(message);
    this.store.state.queue.push(message.id);
    this.store.save();
    this.logger.info("message queued", { id: message.id, contactId: key, source });
    if (autoRun && !this.store.state.paused) this.kickQueue();
    return message;
  }

  kickQueue() {
    if (this.running || this.store.state.paused || this.store.state.emergencyStopped || !this.client.ready) return;
    const nextId = this.store.state.queue[0];
    if (!nextId) return;
    this.store.state.queue.shift();
    this.store.save();
    this.running = this.processQueuedMessage(nextId)
      .catch((error) => {
        this.logger.error("queued message processing failed", { id: nextId, error: redactError(error) });
        this.store.updateMessage(nextId, { status: "failed", error: error.message, updatedAt: new Date().toISOString() });
      })
      .finally(() => {
        this.running = null;
        if (!this.store.state.paused && !this.store.state.emergencyStopped) this.kickQueue();
      });
  }

  async processQueuedMessage(messageId) {
    const message = this.store.listMessages({ limit: 1000 }).find((item) => item.id === messageId);
    if (!message) return;
    this.store.updateMessage(messageId, { status: "running", updatedAt: new Date().toISOString() });
    const threadId = await this.getOrCreateThread(message.contactId);
    await this.runTurn(message, threadId);
  }

  async runTurn(message, threadId) {
    const turnResult = await this.client.request(CLIENT_REQUEST.turnStart, {
      threadId,
      input: makeTextInput(message.text),
      clientUserMessageId: message.id,
    });
    const turnId = turnResult.turn.id;
    this.activeTurns.set(threadId, turnId);
    this.store.updateMessage(message.id, { threadId, turnId, status: "running", updatedAt: new Date().toISOString() });
    this.logger.info("turn started", { messageId: message.id, threadId, turnId });
    return { threadId, turnId };
  }

  async interrupt(contactId) {
    const key = conversationKey(contactId);
    const conv = this.store.getConversation(key);
    if (!conv?.threadId) throw new Error("Conversation has no thread");
    const turnId = this.activeTurns.get(conv.threadId);
    if (!turnId) throw new Error("No active turn for conversation");
    await this.client.request(CLIENT_REQUEST.turnInterrupt, { threadId: conv.threadId, turnId });
    this.activeTurns.delete(conv.threadId);
    this.logger.info("turn interrupt requested", { contactId: key, threadId: conv.threadId, turnId });
    return { threadId: conv.threadId, turnId };
  }

  handleUnexpectedExit() {
    this.logger.warn("app-server exited unexpectedly; restart can be requested via /api/recover");
    this.emit("event", { type: "bridge.error", message: "app-server exited unexpectedly" });
  }

  handleNotification(message) {
    const { method, params } = message;
    this.logger.debug("server notification", { method, params });
    if (!method) return;
    if (method === SERVER_NOTIFICATION.turnStarted && params?.threadId && params?.turn?.id) {
      this.activeTurns.set(params.threadId, params.turn.id);
      this.emit("event", { type: "turn.started", ...params });
      return;
    }
    if (method === SERVER_NOTIFICATION.agentMessageDelta) {
      this.emit("event", { type: "agent.delta", ...params });
      return;
    }
    if (method === SERVER_NOTIFICATION.itemCompleted) {
      const text = extractAgentText(params?.item);
      if (text) {
        const incoming = this.store.listMessages({ limit: 1000 }).find((item) => item.turnId === params.turnId && item.direction === "incoming");
        if (incoming) {
          this.store.updateMessage(incoming.id, { reply: text, status: "answered", updatedAt: new Date().toISOString() });
          this.store.createMessage({
            id: createId("msg"),
            conversationKey: incoming.conversationKey,
            contactId: incoming.contactId,
            source: "codex",
            direction: "outgoing",
            text,
            replyTo: incoming.id,
            status: "pending_confirmation",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }
        this.emit("event", { type: "agent.message", threadId: params.threadId, turnId: params.turnId, text });
      }
      return;
    }
    if (method === SERVER_NOTIFICATION.turnCompleted) {
      if (params?.threadId) this.activeTurns.delete(params.threadId);
      const incoming = this.store.listMessages({ limit: 1000 }).find((item) => item.turnId === params?.turn?.id && item.direction === "incoming");
      if (incoming) {
        const status = params?.turn?.status === "failed" ? "failed" : params?.turn?.status === "interrupted" ? "interrupted" : incoming.reply ? "answered" : "completed";
        this.store.updateMessage(incoming.id, { status, error: params?.turn?.error?.message || null, updatedAt: new Date().toISOString() });
      }
      this.emit("event", { type: "turn.completed", threadId: params?.threadId, turn: params?.turn });
      return;
    }
    if (method === SERVER_NOTIFICATION.error) {
      this.emit("event", { type: "error", ...params });
    }
  }

  async handleApprovalRequest(method, params, requestId) {
    if (!BOOLEAN_APPROVAL_METHODS.has(method) && ![
      SERVER_REQUEST.permissionsApproval,
      SERVER_REQUEST.requestUserInput,
      SERVER_REQUEST.mcpElicitation,
    ].includes(method)) return "decline";
    const approval = {
      id: `approval_${requestId}`,
      requestId,
      method,
      params,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    this.pendingApprovals.set(approval.id, approval);
    this.store.addApproval(approval);
    this.emit("event", { type: "approval.requested", approval });
    this.logger.info("approval requested", { id: approval.id, method, threadId: params?.threadId || params?.conversationId || null });
    return "decline";
  }

  resolveApproval(approvalId, decision) {
    const approval = this.pendingApprovals.get(approvalId);
    if (!approval) throw new Error("Approval not found or not pending");
    this.pendingApprovals.delete(approvalId);
    this.store.updateApproval(approvalId, {
      status: "resolved",
      decision,
      resolvedAt: new Date().toISOString(),
    });
    this.emit("event", { type: "approval.resolved", approvalId, decision });
    return approval;
  }

  getConversation(contactId) {
    return this.store.getConversation(conversationKey(contactId));
  }

  listMessages(options) {
    return this.store.listMessages(options);
  }

  emit(type, payload) {
    this.events.push({ ...payload, receivedAt: new Date().toISOString() });
    if (this.events.length > 500) this.events = this.events.slice(-500);
    if (this.options.onEvent) this.options.onEvent(type, payload);
  }
}
