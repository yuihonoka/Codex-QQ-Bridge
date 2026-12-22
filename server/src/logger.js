import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

function scrub(value) {
  if (value == null) return value;
  if (typeof value === "string") {
    return value
      .replace(/Bearer\s+[A-Za-z0-9._~+\-/]+=*/gi, "Bearer [REDACTED]")
      .replace(/((?:api[_-]?key|token|password|secret|authorization|cookie)\s*[:=]\s*)[^\s,;]+/gi, "$1[REDACTED]");
  }
  if (Array.isArray(value)) return value.map(scrub);
  if (typeof value === "object") {
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      if (/^(api[_-]?key|token|password|secret|authorization|cookie|credentials?)$/i.test(key)) {
        output[key] = "[REDACTED]";
      } else {
        output[key] = scrub(item);
      }
    }
    return output;
  }
  return value;
}

export class FileLogger {
  constructor(filePath, { echo = false } = {}) {
    this.filePath = filePath;
    this.echo = echo;
    if (filePath) mkdirSync(dirname(filePath), { recursive: true });
  }

  write(level, message, meta) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      message: scrub(message),
    };
    if (meta !== undefined) entry.meta = scrub(meta);
    const line = JSON.stringify(entry);
    if (this.filePath) appendFileSync(this.filePath, line + "\n", "utf8");
    if (this.echo) process.stderr.write(line + "\n");
  }

  info(message, meta) { this.write("info", message, meta); }
  warn(message, meta) { this.write("warn", message, meta); }
  error(message, meta) { this.write("error", message, meta); }
  debug(message, meta) { this.write("debug", message, meta); }
}

export function redactError(error) {
  return {
    name: error?.name || "Error",
    message: scrub(error?.message || String(error)),
    code: error?.code,
  };
}
