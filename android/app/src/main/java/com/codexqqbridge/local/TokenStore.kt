package com.codexqqbridge.local

import android.content.Context
import android.content.SharedPreferences

class TokenStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs: SharedPreferences by lazy {
        appContext.getSharedPreferences("bridge_prefs", Context.MODE_PRIVATE)
    }

    fun getToken(): String = prefs.getString(KEY_TOKEN, "").orEmpty()

    fun setToken(value: String) {
        prefs.edit().putString(KEY_TOKEN, value.trim()).apply()
    }

    fun clearToken() {
        prefs.edit().remove(KEY_TOKEN).apply()
    }

    fun isEmergencyStopped(): Boolean = prefs.getBoolean(KEY_EMERGENCY_STOPPED, false)

    fun setEmergencyStopped(value: Boolean) {
        prefs.edit().putBoolean(KEY_EMERGENCY_STOPPED, value).apply()
    }

    fun getLogSummary(): String = prefs.getString(KEY_LOG, "暂无").orEmpty()

    fun appendLog(line: String) {
        val safe = Redactor.scrub(line, getToken())
        val existing = getLogSummary().split("\n").filter { it.isNotBlank() }.takeLast(40)
        val combined = (existing + safe).joinToString("\n")
        prefs.edit().putString(KEY_LOG, combined).apply()
    }

    companion object {
        private const val KEY_TOKEN = "bridge_token"
        private const val KEY_EMERGENCY_STOPPED = "emergency_stopped"
        private const val KEY_LOG = "bridge_log"
    }
}
