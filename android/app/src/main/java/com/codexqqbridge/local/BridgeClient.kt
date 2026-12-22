package com.codexqqbridge.local

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class BridgeClient(
    private val tokenProvider: () -> String?,
    private val baseUrl: String = "http://127.0.0.1:8787",
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(4, TimeUnit.SECONDS)
        .writeTimeout(4, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .build()
) {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    @Volatile
    private var networkCallCount: Int = 0

    internal fun networkCallsForTest(): Int = networkCallCount

    private fun normalizeMethod(method: String): String {
        val normalized = method.trim().uppercase()
        require(normalized in setOf("GET", "POST")) { "Unsupported HTTP method: $method" }
        return normalized
    }

    private fun buildRequest(
        path: String,
        method: String = "GET",
        body: JSONObject? = null,
        requireAuth: Boolean = true
    ): ApiResult<Request> {
        require(baseUrl.startsWith("http://127.0.0.1:") || baseUrl.startsWith("http://localhost:")) {
            "Only local loopback bridge URLs are allowed"
        }
        val normalizedMethod = normalizeMethod(method)
        val token = tokenProvider()?.trim().orEmpty()
        if (requireAuth && token.isEmpty()) {
            return ApiResult(false, null, null, "Token is not configured")
        }
        val builder = Request.Builder()
            .url(baseUrl.trimEnd('/') + path)
            .header("Accept", "application/json")
        if (requireAuth) builder.header("Authorization", "Bearer $token")
        when (normalizedMethod) {
            "GET" -> {
                if (body != null) return ApiResult(false, null, null, "GET request must not have a body")
                builder.get()
            }
            "POST" -> {
                val payload = body ?: JSONObject()
                builder.header("Content-Type", "application/json; charset=utf-8")
                builder.method("POST", payload.toString().toRequestBody(jsonMediaType))
            }
        }
        return ApiResult(true, null, builder.build(), null)
    }

    fun health(): ApiResult<BridgeStatus> {
        val request = buildRequest("/api/health", "GET", requireAuth = false)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { parseStatus(it) }
    }

    fun status(): ApiResult<BridgeStatus> {
        val request = buildRequest("/api/status", "GET", requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { parseStatus(it) }
    }

    fun sendMessage(message: BridgeMessageRequest): ApiResult<JSONObject> {
        val body = JSONObject()
            .put("contactId", message.contactId)
            .put("text", message.text)
            .put("source", message.source)
            .put("autoRun", message.autoRun)
        val request = buildRequest("/api/messages", "POST", body, requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { JSONObject(it) }
    }

    fun whitelist(): ApiResult<List<WhitelistContact>> {
        val request = buildRequest("/api/whitelist", "GET", requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { json ->
            val contacts = mutableListOf<WhitelistContact>()
            val array = JSONObject(json).optJSONArray("contacts") ?: JSONArray()
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                contacts.add(WhitelistContact(
                    contactId = item.optString("contactId"),
                    whitelisted = item.optBoolean("whitelisted", false)
                ))
            }
            contacts
        }
    }

    fun messages(contactId: String, limit: Int = 20): ApiResult<List<ConversationMessage>> {
        val encoded = java.net.URLEncoder.encode(contactId, "UTF-8")
        val request = buildRequest("/api/messages?contactId=$encoded&limit=$limit", "GET", requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { json ->
            val result = mutableListOf<ConversationMessage>()
            val array = JSONObject(json).optJSONArray("messages") ?: JSONArray()
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                result.add(ConversationMessage(
                    id = item.optString("id"),
                    contactId = item.optString("contactId"),
                    direction = item.optString("direction"),
                    text = item.optString("text"),
                    status = item.optString("status"),
                    replyTo = item.optString("replyTo").takeIf { it.isNotBlank() }
                ))
            }
            result
        }
    }

    fun setWhitelist(contactId: String, enabled: Boolean): ApiResult<JSONObject> {
        val body = JSONObject().put("contactId", contactId).put("enabled", enabled)
        val request = buildRequest("/api/whitelist", "POST", body, requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { JSONObject(it) }
    }

    fun pause(): ApiResult<BridgeStatus> {
        val request = buildRequest("/api/pause", "POST", JSONObject(), requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { parseStatus(it) }
    }

    fun resume(): ApiResult<BridgeStatus> {
        val request = buildRequest("/api/resume", "POST", JSONObject(), requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { parseStatus(it) }
    }

    fun emergencyStop(reason: String): ApiResult<BridgeStatus> {
        val body = JSONObject().put("reason", reason)
        val request = buildRequest("/api/emergency-stop", "POST", body, requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { parseStatus(it) }
    }

    fun clearEmergencyStop(): ApiResult<BridgeStatus> {
        val request = buildRequest("/api/emergency-stop/clear", "POST", JSONObject(), requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { parseStatus(it) }
    }

    fun interrupt(contactId: String): ApiResult<JSONObject> {
        val body = JSONObject().put("contactId", contactId)
        val request = buildRequest("/api/interrupt", "POST", body, requireAuth = true)
        if (!request.ok || request.body == null) return ApiResult(false, request.statusCode, null, request.error)
        return execute(request.body).map { JSONObject(it) }
    }

    private fun execute(request: Request): RawResponse {
        networkCallCount += 1
        return try {
            httpClient.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                RawResponse(response.code, body, response.isSuccessful)
            }
        } catch (error: Exception) {
            RawResponse(null, "", false, Redactor.scrub(error.message ?: "network error"))
        }
    }

    private fun parseStatus(json: String): BridgeStatus {
        val obj = JSONObject(json)
        return BridgeStatus(
            started = obj.optBoolean("started", false),
            ready = obj.optBoolean("ready", false),
            paused = obj.optBoolean("paused", false),
            emergencyStopped = obj.optBoolean("emergencyStopped", false),
            queueLength = obj.optInt("queueLength", 0),
            protocolVersion = obj.optString("protocolVersion", "unknown")
        )
    }

    private data class RawResponse(
        val statusCode: Int?,
        val body: String,
        val successful: Boolean,
        val transportError: String? = null
    ) {
        fun <T> map(transform: (String) -> T): ApiResult<T> {
            if (transportError != null) return ApiResult(false, statusCode, null, transportError)
            if (statusCode == 401) return ApiResult(false, statusCode, null, "Unauthorized: invalid or missing token")
            if (!successful) {
                val message = try { JSONObject(body).optString("error", "HTTP $statusCode") } catch (_: Exception) { "HTTP $statusCode" }
                return ApiResult(false, statusCode, null, Redactor.scrub(message))
            }
            return try {
                ApiResult(true, statusCode, transform(body))
            } catch (error: Exception) {
                ApiResult(false, statusCode, null, "Invalid response: ${Redactor.scrub(error.message ?: "parse error")}")
            }
        }
    }
}
