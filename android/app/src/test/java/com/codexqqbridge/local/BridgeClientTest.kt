package com.codexqqbridge.local

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.TimeUnit

class BridgeClientTest {
    private fun serverClient(server: MockWebServer, token: String?): BridgeClient {
        return BridgeClient(
            tokenProvider = { token },
            baseUrl = "http://127.0.0.1:${server.port}"
        )
    }

    @Test
    fun emptyTokenGetReturnsAuthConfigErrorAndSendsZeroRequests() {
        val server = MockWebServer()
        server.start()
        val client = serverClient(server, "   ")
        val result = client.status()
        assertFalse(result.ok)
        assertEquals("Token is not configured", result.error)
        assertNull(result.statusCode)
        assertEquals(0, server.requestCount)
        assertEquals(0, client.networkCallsForTest())
        server.shutdown()
    }

    @Test
    fun emptyTokenPostReturnsAuthConfigErrorAndSendsZeroRequests() {
        val server = MockWebServer()
        server.start()
        val client = serverClient(server, "")
        val result = client.sendMessage(BridgeMessageRequest("qq-alice", "hello", "qq", false))
        assertFalse(result.ok)
        assertEquals("Token is not configured", result.error)
        assertNull(result.statusCode)
        assertEquals(0, server.requestCount)
        assertEquals(0, client.networkCallsForTest())
        server.shutdown()
    }

    @Test
    fun healthAllowsEmptyTokenAndDoesNotSendAuthorization() {
        val server = MockWebServer()
        server.start()
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"ok":true,"started":true,"ready":true,"paused":false,"emergencyStopped":false,"queueLength":0,"protocolVersion":"0.179.0"}"""))
        val client = serverClient(server, "   ")
        val result = client.health()
        assertTrue(result.ok)
        val recorded = requireNotNull(server.takeRequest(2, TimeUnit.SECONDS)) { "MockWebServer did not receive a request" }
        assertEquals("GET", recorded.method)
        assertNull(recorded.getHeader("Authorization"))
        assertEquals(1, server.requestCount)
        server.shutdown()
    }

    @Test
    fun validTokenPostKeepsMethodBodyContentTypeAndBearer() {
        val server = MockWebServer()
        server.start()
        server.enqueue(MockResponse().setResponseCode(202).setBody("""{"message":{"id":"msg_1"}}"""))
        val client = serverClient(server, "test-token")
        val result = client.sendMessage(BridgeMessageRequest("qq-alice", "hello", "qq", false))
        assertTrue(result.ok)
        val recorded = requireNotNull(server.takeRequest(2, TimeUnit.SECONDS)) { "MockWebServer did not receive a request" }
        assertEquals("POST", recorded.method)
        assertEquals("Bearer test-token", recorded.getHeader("Authorization"))
        assertTrue(recorded.getHeader("Content-Type")!!.startsWith("application/json"))
        val body = recorded.body.readUtf8()
        assertTrue(body.contains("\"contactId\":\"qq-alice\""))
        assertTrue(body.contains("\"autoRun\":false"))
        server.shutdown()
    }

    @Test
    fun validTokenGetKeepsGetMethodAndBearer() {
        val server = MockWebServer()
        server.start()
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"contacts":[]}"""))
        val client = serverClient(server, "test-token")
        val result = client.whitelist()
        assertTrue(result.ok)
        val recorded = requireNotNull(server.takeRequest(2, TimeUnit.SECONDS)) { "MockWebServer did not receive a request" }
        assertEquals("GET", recorded.method)
        assertEquals("Bearer test-token", recorded.getHeader("Authorization"))
        assertNull(recorded.getHeader("Content-Type"))
        server.shutdown()
    }

    @Test
    fun invalidToken401IsReturnedWithoutRetry() {
        val server = MockWebServer()
        server.start()
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"error":"Unauthorized"}"""))
        val client = serverClient(server, "wrong-token")
        val result = client.status()
        assertFalse(result.ok)
        assertEquals(401, result.statusCode)
        assertEquals(1, server.requestCount)
        server.shutdown()
    }
}
