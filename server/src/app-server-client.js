import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { EventEmitter } from "node:events";
import {
  PROTOCOL_VERSION,
  CLIENT_REQUEST,
  CLIENT_NOTIFICATION,
  SERVER_REQUEST,
  BOOLEAN_APPROVAL_METHODS,
  buildApprovalResult,
} from "./protocol.js";
import { redactError } from "./logger.js";

export class JsonRpcError extends Error {
  constructor(error) {
    super(error?.message || "JSON-RPC error");
    this.name = "JsonRpcError";
    this.code = error?.code ?? -32000;
    this.data = error?.data;
  }
}

export class AppServerClient extends EventEmitter {
  constructor({
    command = "codex",
    args = ["app-server", "--stdio"],
    cwd = process.cwd(),
    env = process.env,
    logger,
    requestTimeoutMs = 30000,
    approvalHandler,
  } = {}) {
    super();
    this.command = command;
    this.args = args;
    this.cwd = cwd;
    this.env = env;
    this.logger = logger;
    this.requestTimeoutMs = requestTimeoutMs;
    this.approvalHandler = approvalHandler;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.ready = false;
    this.starting = false;
    this.closed = false;
  }

  async start() {
    if (this.ready && this.child) return;
    if (this.starting) {
      return new Promise((resolve, reject) => {
        this.once("ready", resolve);
        this.once("startup-error", reject);
      });
    }
    this.starting = true;
    this.closed = false;
    this.child = spawn(this.command, this.args, {
      cwd: this.cwd,
      env: this.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const child = this.child;
    const stderrLines = createInterface({ input: child.stderr });
    stderrLines.on("line", (line) => this.logger?.warn("codex app-server stderr", { line }));
    const stdoutLines = createInterface({ input: child.stdout });
    stdoutLines.on("line", (line) => this.handleLine(child, line));
    child.on("error", (error) => {
      this.logger?.error("codex app-server spawn error", redactError(error));
      this.rejectAll(new Error(`Failed to start codex app-server: ${error.message}`));
      this.starting = false;
      this.emit("startup-error", error);
    });
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.ready = false;
      this.starting = false;
      const error = new Error(`codex app-server exited (code=${code}, signal=${signal})`);
      this.logger?.warn("codex app-server exited", { code, signal });
      this.rejectAll(error);
      if (!this.closed) this.emit("unexpected-exit", { code, signal, error });
      this.emit("exit", { code, signal });
    });

    try {
      const response = await this.request(CLIENT_REQUEST.initialize, {
        clientInfo: {
          name: "codex-qq-bridge",
          title: "Codex QQ Bridge",
          version: PROTOCOL_VERSION,
        },
        capabilities: {
          experimentalApi: true,
          requestAttestation: false,
        },
      }, this.requestTimeoutMs);
      this.notify(CLIENT_NOTIFICATION.initialized);
      this.ready = true;
      this.starting = false;
      this.logger?.info("codex app-server initialized", {
        userAgent: response?.userAgent,
        codexHome: response?.codexHome,
        platformFamily: response?.platformFamily,
        platformOs: response?.platformOs,
      });
      this.emit("ready", response);
    } catch (error) {
      this.starting = false;
      this.logger?.error("codex app-server initialization failed", redactError(error));
      await this.stop();
      this.emit("startup-error", error);
      throw error;
    }
  }

  handleLine(child, line) {
    if (this.child !== child) return;
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      this.logger?.error("non-JSON line from app-server stdout", { line: trimmed.slice(0, 1000) });
      return;
    }
    if (message.id !== undefined && message.method) {
      this.handleServerRequest(message);
      return;
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new JsonRpcError(message.error));
      else pending.resolve(message.result);
      return;
    }
    if (message.method) this.emit("notification", message);
  }

  async handleServerRequest(message) {
    try {
      let result;
      if (BOOLEAN_APPROVAL_METHODS.has(message.method) || this.approvalHandler && (message.method === SERVER_REQUEST.permissionsApproval || message.method === SERVER_REQUEST.requestUserInput || message.method === SERVER_REQUEST.mcpElicitation)) {
        let decision = "decline";
        if (typeof this.approvalHandler === "function") {
          decision = await this.approvalHandler(message.method, message.params || {}, message.id);
        }
        result = buildApprovalResult(message.method, decision, message.params || {});
      } else if (message.method === SERVER_REQUEST.toolCall) {
        result = { contentItems: [], success: false };
      } else if (message.method === SERVER_REQUEST.authTokenRefresh) {
        this.write({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Account credential refresh is not supported by local bridge" } });
        return;
      } else {
        this.write({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Unsupported server request: ${message.method}` } });
        return;
      }
      this.write({ jsonrpc: "2.0", id: message.id, result });
    } catch (error) {
      this.logger?.error("server request handling failed", { method: message.method, error: redactError(error) });
      this.write({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: error.message || "server request failed" } });
    }
  }

  write(message) {
    if (!this.child || !this.child.stdin || this.child.stdin.destroyed) {
      throw new Error("codex app-server is not running");
    }
    this.child.stdin.write(JSON.stringify(message) + "\n", "utf8");
  }

  notify(method, params) {
    const message = { jsonrpc: "2.0", method };
    if (params !== undefined) message.params = params;
    this.write(message);
  }

  request(method, params, timeoutMs = this.requestTimeoutMs) {
    const id = this.nextId++;
    const message = { jsonrpc: "2.0", id, method };
    if (params !== undefined) message.params = params;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`JSON-RPC request timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.write(message);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  rejectAll(error) {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }

  async stop() {
    this.closed = true;
    this.ready = false;
    const child = this.child;
    this.child = null;
    this.rejectAll(new Error("codex app-server stopped"));
    if (!child) return;
    try { child.stdin?.end(); } catch {}
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} resolve(); }, 2000);
        child.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    }
  }
}
