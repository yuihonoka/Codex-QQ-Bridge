package com.codexqqbridge.local

class MessageDeduplicator(
    private val ttlMs: Long = 15_000L,
    private val maxEntries: Int = 256
) {
    private val seen = LinkedHashMap<String, Long>(maxEntries, 0.75f, true)

    @Synchronized
    fun isDuplicate(eventId: String, nowMs: Long = System.currentTimeMillis()): Boolean {
        purge(nowMs)
        val previous = seen[eventId]
        if (previous != null && nowMs - previous <= ttlMs) return true
        seen[eventId] = nowMs
        while (seen.size > maxEntries) {
            val eldest = seen.entries.iterator()
            if (eldest.hasNext()) {
                eldest.next()
                eldest.remove()
            } else break
        }
        return false
    }

    @Synchronized
    fun clear() = seen.clear()

    private fun purge(nowMs: Long) {
        val iterator = seen.entries.iterator()
        while (iterator.hasNext()) {
            val entry = iterator.next()
            if (nowMs - entry.value > ttlMs) iterator.remove()
        }
    }
}
