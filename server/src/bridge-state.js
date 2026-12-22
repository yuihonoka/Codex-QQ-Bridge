import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { dirname } from "node:path";

const DEFAULT_STATE = {
  version: 1,
  paused: false,
  emergencyStopped: false,
  conversations: {},
  queue: [],
  messages: [],
  approvals: [],
};

export class JsonStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = this.load();
    if (filePath) mkdirSync(dirname(filePath), { recursive: true });
  }

  load() {
    if (!this.filePath || !existsSync(this.filePath)) return structuredClone(DEFAULT_STATE);
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8"));
      return { ...structuredClone(DEFAULT_STATE), ...parsed };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  save() {
    if (!this.filePath) return;
    const temp = `${this.filePath}.tmp`;
    writeFileSync(temp, JSON.stringify(this.state, null, 2), "utf8");
    renameSync(temp, this.filePath);
  }

  getConversation(key) {
    return this.state.conversations[key] || null;
  }

  setConversation(key, value) {
    this.state.conversations[key] = value;
    this.save();
  }

  createMessage(message) {
    this.state.messages.push(message);
    if (this.state.messages.length > 1000) this.state.messages = this.state.messages.slice(-1000);
    this.save();
    return message;
  }

  updateMessage(id, patch) {
    const message = this.state.messages.find((item) => item.id === id);
    if (!message) return null;
    Object.assign(message, patch);
    this.save();
    return message;
  }

  listMessages({ conversationKey, limit = 100 } = {}) {
    let items = this.state.messages;
    if (conversationKey) items = items.filter((item) => item.conversationKey === conversationKey);
    return items.slice(-limit);
  }

  addApproval(approval) {
    this.state.approvals.push(approval);
    if (this.state.approvals.length > 200) this.state.approvals = this.state.approvals.slice(-200);
    this.save();
  }

  getApproval(id) {
    return this.state.approvals.find((item) => item.id === id) || null;
  }

  updateApproval(id, patch) {
    const item = this.getApproval(id);
    if (!item) return null;
    Object.assign(item, patch);
    this.save();
    return item;
  }
}

export function createId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
