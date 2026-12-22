import { writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createBridgeServer } from "./server.js";

const host = "127.0.0.1";
const port = Number(process.env.BRIDGE_PORT || 8787);
const dataDir = resolve(process.env.BRIDGE_DATA_DIR || join(process.cwd(), "data"));
const token = process.env.BRIDGE_TOKEN || (await import("node:crypto")).randomBytes(32).toString("hex");
const codexCwd = resolve(process.env.CODEX_CWD || process.cwd());

mkdirSync(join(dataDir, "logs"), { recursive: true });
const tokenFile = join(dataDir, "bridge.token");
writeFileSync(tokenFile, token + "\n", { encoding: "utf8", mode: 0o600 });

const app = createBridgeServer({
  host,
  port,
  token,
  dataDir,
  codexCwd,
  codexCommand: process.env.CODEX_COMMAND || "codex",
});

await app.start();
const address = app.address();
process.stderr.write(JSON.stringify({
  service: "codex-qq-bridge",
  listen: `http://${host}:${address.port}`,
  tokenFile,
}) + "\n");

async function shutdown() {
  try { await app.stop(); } catch {}
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
