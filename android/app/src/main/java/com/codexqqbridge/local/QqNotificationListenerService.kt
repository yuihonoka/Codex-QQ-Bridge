package com.codexqqbridge.local

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

class QqNotificationListenerService : NotificationListenerService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val deduplicator = MessageDeduplicator()
    private val replyActions = ConcurrentHashMap<String, Notification.Action>()
    private val pendingReplyByContact = ConcurrentHashMap<String, Notification.Action>()
    private val latestNotificationKeyByContact = ConcurrentHashMap<String, String>()
    private lateinit var tokenStore: TokenStore
    private lateinit var bridgeClient: BridgeClient

    override fun onCreate() {
        super.onCreate()
        instance = this
        tokenStore = TokenStore(applicationContext)
        bridgeClient = BridgeClient(
            tokenProvider = { tokenStore.getToken() },
            baseUrl = "http://127.0.0.1:8787"
        )
        ensureConfirmationChannel()
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        scope.cancel()
        super.onDestroy()
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        tokenStore.appendLog("通知监听已连接")
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        tokenStore.appendLog("通知监听已断开")
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val event = sbn ?: return
        val parsed = QqNotificationParser.parse(event) ?: return
        if (tokenStore.isEmergencyStopped()) {
            tokenStore.appendLog("紧急停止中，忽略通知")
            return
        }
        if (deduplicator.isDuplicate(parsed.eventId)) {
            tokenStore.appendLog("忽略重复通知")
            return
        }
        val replyAction = QqNotificationParser.findReplyAction(event.notification)
        if (replyAction == null) {
            replyActions.remove(event.key)
            pendingReplyByContact.remove(parsed.sender)
            latestNotificationKeyByContact.remove(parsed.sender)
        } else {
            replyActions[event.key] = replyAction
            pendingReplyByContact[parsed.sender] = replyAction
            latestNotificationKeyByContact[parsed.sender] = event.key
        }

        scope.launch {
            forwardNotification(parsed, replyAction != null)
        }
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        val key = sbn?.key ?: return
        val removedAction = replyActions.remove(key)
        val staleContact = pendingReplyByContact.entries.firstOrNull { it.value === removedAction }?.key
        if (staleContact != null && latestNotificationKeyByContact[staleContact] == key) {
            pendingReplyByContact.remove(staleContact)
            latestNotificationKeyByContact.remove(staleContact)
        }
        super.onNotificationRemoved(sbn)
    }

    private fun forwardNotification(parsed: QqNotificationMessage, replyActionAvailable: Boolean) {
        if (tokenStore.isEmergencyStopped()) return
        if (tokenStore.isEmergencyStopped()) return
        val whitelistResult = bridgeClient.whitelist()
        if (!whitelistResult.ok) {
            tokenStore.appendLog("白名单获取失败，默认拒绝转发: ${whitelistResult.error ?: "unknown"}")
            return
        }
        val allowed = whitelistResult.body.orEmpty().any { it.contactId == parsed.sender && it.whitelisted }
        if (!allowed) {
            tokenStore.appendLog("联系人不在白名单，拒绝转发: ${Redactor.preview(parsed.sender, 24)}")
            return
        }
        if (tokenStore.isEmergencyStopped()) return
        val result = bridgeClient.sendMessage(
            BridgeMessageRequest(
                contactId = parsed.sender,
                text = parsed.message,
                source = "qq",
                autoRun = false
            )
        )
        if (!result.ok) {
            tokenStore.appendLog("消息转发失败: ${result.error ?: "unknown"}")
            return
        }
        tokenStore.appendLog("已转发 QQ 消息: ${Redactor.preview(parsed.sender, 24)} -> ${Redactor.preview(parsed.message, 32)}")
        if (tokenStore.isEmergencyStopped()) return
        val reply = awaitReply(parsed.sender)
        if (tokenStore.isEmergencyStopped()) return
        if (reply != null && replyActionAvailable) {
            showReplyConfirmation(parsed.sender, reply)
        } else if (reply != null) {
            showNoRemoteInputNotice(parsed.sender, reply)
        }
    }

    private fun awaitReply(contactId: String): String? {
        val deadline = System.currentTimeMillis() + 30_000L
        while (System.currentTimeMillis() < deadline) {
            val result = bridgeClient.messages(contactId, 20)
            if (result.ok) {
                val reply = result.body.orEmpty().lastOrNull {
                    it.contactId == contactId &&
                        it.direction == "outgoing" &&
                        it.status == "pending_confirmation"
                }
                if (reply != null) return reply.text
            }
            if (tokenStore.isEmergencyStopped()) return null
            try {
                Thread.sleep(500)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                return null
            }
        }
        return null
    }

    private fun ensureConfirmationChannel() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_CONFIRMATION,
                "Codex QQ 回复确认",
                NotificationManager.IMPORTANCE_HIGH
            )
        )
    }

    private fun showReplyConfirmation(contactId: String, reply: String) {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(MainActivity.EXTRA_CONTACT_ID, contactId)
            putExtra(MainActivity.EXTRA_REPLY_TEXT, reply)
        }
        val pending = PendingIntent.getActivity(
            this,
            contactId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(this, CHANNEL_CONFIRMATION)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Codex 回复待确认")
            .setContentText("联系人：$contactId，点击后确认是否发送")
            .setContentIntent(pending)
            .setAutoCancel(true)
            .build()
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(contactId.hashCode(), notification)
    }

    private fun showNoRemoteInputNotice(contactId: String, reply: String) {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(MainActivity.EXTRA_CONTACT_ID, contactId)
            putExtra(MainActivity.EXTRA_REPLY_TEXT, reply)
        }
        val pending = PendingIntent.getActivity(
            this,
            (contactId.hashCode() + 17),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(this, CHANNEL_CONFIRMATION)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Codex 回复已生成")
            .setContentText("当前通知不支持快捷回复，请打开应用复制或手动打开 QQ")
            .setContentIntent(pending)
            .setAutoCancel(true)
            .build()
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(contactId.hashCode() + 17, notification)
    }

    fun hasRemoteInput(contactId: String): Boolean = pendingReplyByContact.containsKey(contactId)

    fun sendConfirmedReply(contactId: String, replyText: String): Boolean {
        if (tokenStore.isEmergencyStopped()) {
            tokenStore.appendLog("紧急停止中，禁止快捷回复")
            return false
        }
        if (replyText.isBlank()) return false
        val action = pendingReplyByContact[contactId] ?: return false
        val inputs = action.remoteInputs
        if (inputs == null || inputs.isEmpty()) return false
        val intent = Intent()
        val bundle = android.os.Bundle()
        val resultKey = inputs.first().resultKey ?: Notification.EXTRA_TEXT
        bundle.putCharSequence(resultKey, replyText)
        RemoteInput.addResultsToIntent(inputs, intent, bundle)
        return try {
            action.actionIntent.send(applicationContext, 0, intent)
            tokenStore.appendLog("已通过用户确认发送 QQ 快捷回复")
            true
        } catch (error: Exception) {
            tokenStore.appendLog("快捷回复发送失败: ${Redactor.scrub(error.message ?: "unknown")}")
            false
        }
    }

    companion object {
        const val CHANNEL_CONFIRMATION = "reply_confirmation"
        @Volatile
        var instance: QqNotificationListenerService? = null
            private set
    }
}
