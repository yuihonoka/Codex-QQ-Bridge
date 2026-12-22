package com.codexqqbridge.local

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationLogicTest {
    @Test
    fun qqPackagesAreRecognized() {
        assertTrue(QqNotificationParser.isQqPackage("com.tencent.mobileqq"))
        assertTrue(QqNotificationParser.isQqPackage("com.tencent.tim"))
        assertFalse(QqNotificationParser.isQqPackage("com.tencent.mm"))
        assertFalse(QqNotificationParser.isQqPackage(null))
    }

    @Test
    fun duplicateNotificationIsFilteredWithinTtl() {
        val deduplicator = MessageDeduplicator(ttlMs = 15_000, maxEntries = 8)
        assertFalse(deduplicator.isDuplicate("event-1", 1_000))
        assertTrue(deduplicator.isDuplicate("event-1", 2_000))
        assertFalse(deduplicator.isDuplicate("event-2", 2_000))
        assertFalse(deduplicator.isDuplicate("event-1", 20_000))
    }

    @Test
    fun redactorRemovesTokenAndBearerValues() {
        val token = "secret-token-123"
        val text = "Authorization: Bearer abc.def token=$token password=hello"
        val redacted = Redactor.scrub(text, token)
        assertFalse(redacted.contains("abc.def"))
        assertFalse(redacted.contains(token))
        assertFalse(redacted.contains("hello"))
        assertTrue(redacted.contains("[REDACTED]"))
    }

    @Test
    fun previewTruncatesLongMessages() {
        val value = "x".repeat(200)
        val preview = Redactor.preview(value, 40)
        assertTrue(preview.length <= 41)
        assertTrue(preview.endsWith("…"))
    }
}
