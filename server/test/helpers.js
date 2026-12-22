import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createBridgeServer } from "../src/server.js";

export function makeTempDir(prefix = "codex-qq-bridge-test-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

export async function startMockBridge(options = {}) {
  const dir = options.tempDir || makeTempDir();
  const mockPath = resolve("src/mock-app-server.js");
  const app = createBridgeServer({
    port: 0,
    dataDir: join(dir, "data"),
    codexCwd: dir,
    token: "test-token",
    codexCommand: process.execPath,
    codexArgs: [mockPath],
    codexEnv: process.env,
    ...options,
  });
  await app.start();
  return { app, dir, base: `http://127.0.0.1:${app.address().port}` };
}

export async function cleanupBridge(ctx) {
  if (!ctx) return;
  try { await ctx.app.stop(); } catch {}
  if (ctx.dir) {
    try { rmSync(ctx.dir, { recursive: true, force: true }); } catch {}
  }
}

export async function api(base, path, { method = "GET", body, token = "test-token" } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

export function waitFor(predicate, { timeout = 5000, interval = 20 } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = async () => {
      try {
        const value = await predicate();
        if (value) return resolve(value);
      } catch {}
      if (Date.now() - started > timeout) return reject(new Error("waitFor timeout"));
      setTimeout(tick, interval);
    };
    tick();
  });
}

export async function allowContact(base, contactId) {
  const result = await api(base, "/api/whitelist", { method: "POST", body: { contactId, enabled: true } });
  if (result.status !== 200) throw new Error(`allowContact failed: ${result.status}`);
  return result.body;
}
