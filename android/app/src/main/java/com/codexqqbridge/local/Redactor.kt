package com.codexqqbridge.local

object Redactor {
    private val bearerRegex = Regex("(?i)Bearer\\s+[A-Za-z0-9._~+/=-]+")
    private val keyValueRegex = Regex("(?i)((?:api[_-]?key|token|password|secret|authorization|cookie)\\s*[:=]\\s*)[^\\s,;]+")

    fun scrub(value: String, token: String? = null): String {
        var result = value
        if (!token.isNullOrBlank()) {
            result = result.replace(token, "[REDACTED]")
        }
        result = bearerRegex.replace(result, "Bearer [REDACTED]")
        return keyValueRegex.replace(result, "$1[REDACTED]")
    }

    fun preview(value: String, max: Int = 80): String {
        val text = scrub(value).replace("\n", " ").trim()
        return if (text.length <= max) text else text.take(max) + "…"
    }
}
