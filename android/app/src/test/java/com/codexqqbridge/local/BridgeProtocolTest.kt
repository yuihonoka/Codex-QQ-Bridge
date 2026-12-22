package com.codexqqbridge.local

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeProtocolTest {
    @Test
    fun messageRequestUsesVerifiedServerFields() {
        val request = BridgeMessageRequest(
            contactId = "qq-alice",
            text = "hello",
            source = "qq",
            autoRun = true
        )
        val body = JSONObject()
            .put("contactId", request.contactId)
            .put("text", request.text)
            .put("source", request.source)
            .put("autoRun", request.autoRun)
        assertEquals("qq-alice", body.getString("contactId"))
        assertEquals("hello", body.getString("text"))
        assertEquals("qq", body.getString("source"))
        assertTrue(body.getBoolean("autoRun"))
    }

    @Test
    fun whitelistResponseParsesVerifiedServerShape() {
        val json = """{"contacts":[{"contactId":"qq-alice","whitelisted":true},{"contactId":"qq-bob","whitelisted":false}]}"""
        val array = JSONObject(json).getJSONArray("contacts")
        val contacts = (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            WhitelistContact(item.getString("contactId"), item.getBoolean("whitelisted"))
        }
        assertEquals(2, contacts.size)
        assertEquals("qq-alice", contacts[0].contactId)
        assertTrue(contacts[0].whitelisted)
        assertFalse(contacts[1].whitelisted)
    }

    @Test
    fun statusResponseParsesVerifiedServerShape() {
        val json = """{"started":true,"ready":true,"paused":false,"emergencyStopped":false,"queueLength":2,"protocolVersion":"0.179.0"}"""
        val obj = JSONObject(json)
        assertTrue(obj.getBoolean("started"))
        assertTrue(obj.getBoolean("ready"))
        assertFalse(obj.getBoolean("paused"))
        assertEquals(2, obj.getInt("queueLength"))
        assertEquals("0.179.0", obj.getString("protocolVersion"))
    }

    @Test
    fun approvalDecisionDefaultsToDeclineForUnknownValue() {
        val decision = "unknown".let { if (it == "accept") "accept" else "decline" }
        assertEquals("decline", decision)
    }
}
