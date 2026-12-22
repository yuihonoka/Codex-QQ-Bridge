package com.codexqqbridge.local

data class QqNotificationMessage(
    val eventId: String,
    val packageName: String,
    val sender: String,
    val message: String,
    val timestamp: Long,
    val remoteInputSupported: Boolean,
    val notificationKey: String? = null
)

data class BridgeMessageRequest(
    val contactId: String,
    val text: String,
    val source: String = "qq",
    val autoRun: Boolean = true
)

data class WhitelistContact(
    val contactId: String,
    val whitelisted: Boolean
)

data class BridgeStatus(
    val started: Boolean,
    val ready: Boolean,
    val paused: Boolean,
    val emergencyStopped: Boolean,
    val queueLength: Int,
    val protocolVersion: String
)

data class ConversationMessage(
    val id: String,
    val contactId: String,
    val direction: String,
    val text: String,
    val status: String,
    val replyTo: String? = null
)

data class ApiResult<T>(
    val ok: Boolean,
    val statusCode: Int? = null,
    val body: T? = null,
    val error: String? = null
)
