export const PROTOCOL_VERSION = "0.179.0";

export const CLIENT_REQUEST = Object.freeze({
  initialize: "initialize",
  threadStart: "thread/start",
  threadResume: "thread/resume",
  turnStart: "turn/start",
  turnInterrupt: "turn/interrupt",
  turnSteer: "turn/steer",
  modelList: "model/list",
  threadList: "thread/list",
  threadRead: "thread/read",
});

export const CLIENT_NOTIFICATION = Object.freeze({
  initialized: "initialized",
});

export const SERVER_NOTIFICATION = Object.freeze({
  threadStarted: "thread/started",
  threadStatusChanged: "thread/status/changed",
  turnStarted: "turn/started",
  turnCompleted: "turn/completed",
  itemStarted: "item/started",
  itemCompleted: "item/completed",
  agentMessageDelta: "item/agentMessage/delta",
  error: "error",
});

export const SERVER_REQUEST = Object.freeze({
  commandExecutionApproval: "item/commandExecution/requestApproval",
  fileChangeApproval: "item/fileChange/requestApproval",
  permissionsApproval: "item/permissions/requestApproval",
  legacyExecApproval: "execCommandApproval",
  legacyPatchApproval: "applyPatchApproval",
  toolCall: "item/tool/call",
  requestUserInput: "item/tool/requestUserInput",
  mcpElicitation: "mcpServer/elicitation/request",
  authTokenRefresh: "account/chatgptAuthTokens/refresh",
  attestation: "attestation/generate",
});

export const BOOLEAN_APPROVAL_METHODS = new Set([
  SERVER_REQUEST.commandExecutionApproval,
  SERVER_REQUEST.fileChangeApproval,
  SERVER_REQUEST.legacyExecApproval,
  SERVER_REQUEST.legacyPatchApproval,
]);

export const ALL_SERVER_REQUEST_METHODS = new Set(Object.values(SERVER_REQUEST));

export function makeTextInput(text) {
  return [{ type: "text", text: String(text), text_elements: [] }];
}

export function extractAgentText(item) {
  if (!item || typeof item !== "object") return "";
  if (item.type !== "agentMessage") return "";
  return typeof item.text === "string" ? item.text : "";
}

export function buildApprovalResult(method, decision) {
  const value = String(decision ?? "").toLowerCase();
  const accept = value === "accept" || value === "approved" || value === "acceptforsession" || value === "approved_for_session";
  if (method === SERVER_REQUEST.commandExecutionApproval || method === SERVER_REQUEST.fileChangeApproval) {
    if (value === "acceptforsession" || value === "approved_for_session") return { decision: "acceptForSession" };
    if (value === "cancel" || value === "abort") return { decision: "cancel" };
    return { decision: accept ? "accept" : "decline" };
  }
  if (method === SERVER_REQUEST.legacyExecApproval || method === SERVER_REQUEST.legacyPatchApproval) {
    if (accept) return { decision: "approved" };
    if (value === "cancel" || value === "abort") return { decision: "abort" };
    return { decision: { denied: { rejection: "Denied by user" } } };
  }
  if (method === SERVER_REQUEST.requestUserInput) {
    return { answers: {} };
  }
  if (method === SERVER_REQUEST.mcpElicitation) {
    return { action: accept ? "accept" : value === "cancel" ? "cancel" : "decline", content: null, _meta: null };
  }
  if (method === SERVER_REQUEST.permissionsApproval) {
    const params = arguments[2] || {};
    return { permissions: params.permissions || {}, scope: "turn" };
  }
  return {};
}
