import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BridgeService } from "./bridge-service.js";
import { FileLogger } from "./logger.js";

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(data),
    "cache-control": "no-store",
  });
  res.end(data);
}

function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createBridgeServer(options = {}) {
  const host = "127.0.0.1";
  const port = Number(options.port ?? 8787);
  const token = options.token || randomBytes(32).toString("hex");
  const dataDir = options.dataDir || join(process.cwd(), "data");
  mkdirSync(dataDir, { recursive: true });
  const logger = options.logger || new FileLogger(join(dataDir, "logs", "bridge.log"));
  const bridge = options.bridge || new BridgeService({ ...options, dataDir, logger });
  const eventClients = new Set();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${host}:${port}`);
      const path = url.pathname;
      if (path === "/api/health" && req.method === "GET") {
        return sendJson(res, 200, { ok: true, service: "codex-qq-bridge", ...bridge.status() });
      }
      const auth = req.headers.authorization || "";
      const provided = auth.startsWith("Bearer ") ? auth.slice(7) : req.headers["x-bridge-token"];
      if (!safeEqual(provided, token)) {
        return sendJson(res, 401, { error: "Unauthorized" });
      }

      if (path === "/api/status" && req.method === "GET") {
        return sendJson(res, 200, bridge.status());
      }
      if (path === "/api/messages" && req.method === "POST") {
        const body = await readJson(req);
        const message = await bridge.enqueueMessage({
          contactId: body.contactId || "default",
          text: body.text,
          source: body.source || "qq",
          autoRun: body.autoRun !== false,
        });
        return sendJson(res, 202, { message });
      }
      if (path === "/api/messages" && req.method === "GET") {
        const contactId = url.searchParams.get("contactId") || undefined;
        const limit = Math.min(Number(url.searchParams.get("limit") || 100), 1000);
        return sendJson(res, 200, { messages: bridge.listMessages({ conversationKey: contactId, limit }) });
      }
      if (path === "/api/interrupt" && req.method === "POST") {
        const body = await readJson(req);
        const result = await bridge.interrupt(body.contactId || "default");
        return sendJson(res, 200, result);
      }
      if (path === "/api/pause" && req.method === "POST") {
        return sendJson(res, 200, bridge.pause());
      }
      if (path === "/api/resume" && req.method === "POST") {
        return sendJson(res, 200, bridge.resume());
      }
      if (path === "/api/emergency-stop" && req.method === "POST") {
        const body = await readJson(req);
        return sendJson(res, 200, bridge.emergencyStop(body.reason));
      }
      if (path === "/api/emergency-stop/clear" && req.method === "POST") {
        return sendJson(res, 200, bridge.clearEmergencyStop());
      }
      if (path === "/api/whitelist" && req.method === "GET") {
        const contacts = Object.values(bridge.store.state.conversations).map((conversation) => ({
          contactId: conversation.contactId,
          whitelisted: Boolean(conversation.whitelisted),
        }));
        return sendJson(res, 200, { contacts });
      }
      if (path === "/api/whitelist" && req.method === "POST") {
        const body = await readJson(req);
        if (!body.contactId) return sendJson(res, 400, { error: "contactId is required" });
        return sendJson(res, 200, bridge.setWhitelist(body.contactId, body.enabled !== false));
      }
      if (path === "/api/conversation" && req.method === "GET") {
        const contactId = url.searchParams.get("contactId") || "default";
        return sendJson(res, 200, { conversation: bridge.getConversation(contactId) });
      }
      if (path === "/api/approvals" && req.method === "GET") {
        return sendJson(res, 200, { approvals: [...bridge.pendingApprovals.values()] });
      }
      if (path === "/api/approvals/resolve" && req.method === "POST") {
        const body = await readJson(req);
        if (!body.id) return sendJson(res, 400, { error: "id is required" });
        const approval = bridge.resolveApproval(body.id, body.decision || "decline");
        return sendJson(res, 200, { approval });
      }
      if (path === "/api/events" && req.method === "GET") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        res.write(`event: status\ndata: ${JSON.stringify(bridge.status())}\n\n`);
        eventClients.add(res);
        req.on("close", () => eventClients.delete(res));
        return;
      }
      return sendJson(res, 404, { error: "Not found" });
    } catch (error) {
      logger.error("http request failed", { error: error.message });
      if (!res.headersSent) return sendJson(res, 500, { error: error.message });
      res.end();
    }
  });

  bridge.options.onEvent = (type, payload) => {
    const frame = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of eventClients) {
      try { client.write(frame); } catch { eventClients.delete(client); }
    }
  };

  return {
    server,
    bridge,
    token,
    host,
    port,
    async start() {
      await bridge.start();
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, resolve);
      });
      logger.info("http server listening", { host, port });
      return this.address();
    },
    async stop() {
      for (const client of eventClients) {
        try { client.end(); } catch {}
      }
      eventClients.clear();
      await new Promise((resolve) => server.close(() => resolve()));
      await bridge.stop();
    },
    address() {
      return server.address();
    },
  };
}
