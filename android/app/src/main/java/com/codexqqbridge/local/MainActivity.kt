package com.codexqqbridge.local

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {
    private lateinit var tokenStore: TokenStore
    private lateinit var bridgeClient: BridgeClient
    private lateinit var statusText: TextView
    private lateinit var tokenInput: EditText
    private lateinit var whitelistInput: EditText
    private lateinit var whitelistText: TextView
    private lateinit var logText: TextView
    private var pendingContactId: String? = null
    private var pendingReplyText: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        tokenStore = TokenStore(applicationContext)
        bridgeClient = BridgeClient(
            tokenProvider = { tokenStore.getToken() },
            baseUrl = "http://127.0.0.1:8787"
        )
        statusText = findViewById(R.id.statusText)
        tokenInput = findViewById(R.id.tokenInput)
        whitelistInput = findViewById(R.id.whitelistInput)
        whitelistText = findViewById(R.id.whitelistText)
        logText = findViewById(R.id.logText)
        tokenInput.setText(tokenStore.getToken())
        pendingContactId = intent.getStringExtra(EXTRA_CONTACT_ID)
        pendingReplyText = intent.getStringExtra(EXTRA_REPLY_TEXT)

        findViewById<Button>(R.id.notificationPermissionButton).setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
        findViewById<Button>(R.id.saveTokenButton).setOnClickListener {
            val token = tokenInput.text.toString().trim()
            if (token.isEmpty()) {
                toast("Token 不能为空")
                return@setOnClickListener
            }
            tokenStore.setToken(token)
            toast("Token 已保存")
            refreshStatus()
        }
        findViewById<Button>(R.id.clearTokenButton).setOnClickListener {
            tokenStore.clearToken()
            tokenInput.setText("")
            toast("Token 已清除")
            refreshStatus()
        }
        findViewById<Button>(R.id.refreshWhitelistButton).setOnClickListener { refreshWhitelist() }
        findViewById<Button>(R.id.pauseButton).setOnClickListener { control { bridgeClient.pause() } }
        findViewById<Button>(R.id.resumeButton).setOnClickListener { control { bridgeClient.resume() } }
        findViewById<Button>(R.id.interruptButton).setOnClickListener {
            val contactId = whitelistInput.text.toString().trim().ifEmpty { pendingContactId ?: "default" }
            lifecycleScope.launch {
                val result = withContext(Dispatchers.IO) { bridgeClient.interrupt(contactId) }
                if (result.ok) toast("已请求中断") else toast(result.error ?: "中断失败")
                refreshStatus()
            }
        }
        findViewById<Button>(R.id.emergencyStopButton).setOnClickListener {
            tokenStore.setEmergencyStopped(true)
            tokenStore.appendLog("用户触发紧急停止")
            control { bridgeClient.emergencyStop("android emergency stop") }
            refreshLog()
        }
        findViewById<Button>(R.id.clearEmergencyButton).setOnClickListener {
            tokenStore.setEmergencyStopped(false)
            tokenStore.appendLog("用户解除紧急停止")
            control { bridgeClient.clearEmergencyStop() }
            refreshLog()
        }
        findViewById<Button>(R.id.addWhitelistButton).setOnClickListener { updateWhitelist(true) }
        findViewById<Button>(R.id.removeWhitelistButton).setOnClickListener { updateWhitelist(false) }
        refreshStatus()
        refreshWhitelist()
        refreshLog()
        handlePendingReply()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        pendingContactId = intent.getStringExtra(EXTRA_CONTACT_ID)
        pendingReplyText = intent.getStringExtra(EXTRA_REPLY_TEXT)
        handlePendingReply()
    }

    private fun handlePendingReply() {
        val contactId = pendingContactId
        val reply = pendingReplyText
        if (contactId == null || reply == null) return
        val listener = QqNotificationListenerService.instance
        val remoteSupported = listener?.hasRemoteInput(contactId) == true
        if (remoteSupported) {
            androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle("确认发送 QQ 快捷回复")
                .setMessage("联系人：$contactId\n\n回复内容：\n$reply")
                .setPositiveButton("确认发送") { _, _ ->
                    val sent = if (tokenStore.isEmergencyStopped()) false else listener?.sendConfirmedReply(contactId, reply) == true
                    toast(if (sent) "快捷回复已发送" else "快捷回复被阻止或发送失败")
                    pendingContactId = null
                    pendingReplyText = null
                }
                .setNeutralButton("复制回复") { _, _ ->
                    copyToClipboard(reply)
                    toast("回复已复制")
                }
                .setNegativeButton("取消") { _, _ -> }
                .show()
        } else {
            androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle("当前通知不支持快捷回复")
                .setMessage("联系人：$contactId\n\n回复内容：\n$reply")
                .setPositiveButton("复制回复") { _, _ ->
                    copyToClipboard(reply)
                    toast("回复已复制")
                }
                .setNeutralButton("打开 QQ") { _, _ ->
                    copyToClipboard(reply)
                    openQq()
                }
                .setNegativeButton("取消") { _, _ -> }
                .show()
        }
    }

    private fun copyToClipboard(text: String) {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Codex reply", text))
    }

    private fun openQq() {
        val intent = packageManager.getLaunchIntentForPackage("com.tencent.mobileqq")
        if (intent == null) {
            toast("未找到 QQ 应用")
        } else {
            startActivity(intent)
        }
    }

    private fun control(block: () -> ApiResult<BridgeStatus>) {
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) { block() }
            if (!result.ok) toast(result.error ?: "操作失败")
            refreshStatus()
        }
    }

    private fun updateWhitelist(enabled: Boolean) {
        val contactId = whitelistInput.text.toString().trim()
        if (contactId.isEmpty()) {
            toast("请输入联系人 ID")
            return
        }
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) { bridgeClient.setWhitelist(contactId, enabled) }
            if (!result.ok) toast(result.error ?: "白名单更新失败") else toast(if (enabled) "已加入白名单" else "已移出白名单")
            refreshWhitelist()
        }
    }

    private fun refreshStatus() {
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) { bridgeClient.status() }
            val localStop = tokenStore.isEmergencyStopped()
            if (result.ok && result.body != null) {
                val s = result.body
                statusText.text = "已连接 | paused=${s.paused} | emergencyStop=${s.emergencyStopped || localStop} | queue=${s.queueLength}"
            } else {
                statusText.text = "未连接: ${result.error ?: "unknown"}"
            }
        }
    }

    private fun refreshWhitelist() {
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) { bridgeClient.whitelist() }
            if (result.ok) {
                val contacts = result.body.orEmpty().filter { it.whitelisted }
                whitelistText.text = if (contacts.isEmpty()) "白名单：空（默认拒绝转发）" else "白名单：\n" + contacts.joinToString("\n") { it.contactId }
            } else {
                whitelistText.text = "白名单：获取失败，默认拒绝转发"
            }
        }
    }

    private fun refreshLog() {
        logText.text = "日志：\n" + tokenStore.getLogSummary()
    }

    private fun toast(message: String) {
        Toast.makeText(this, Redactor.scrub(message), Toast.LENGTH_SHORT).show()
    }

    companion object {
        const val EXTRA_CONTACT_ID = "contact_id"
        const val EXTRA_REPLY_TEXT = "reply_text"
    }
}
