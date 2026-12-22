package com.codexqqbridge.local

import android.app.Notification
import android.app.RemoteInput
import android.os.Build
import android.os.Bundle
import android.service.notification.StatusBarNotification

object QqNotificationParser {
    private val qqPackages = setOf("com.tencent.mobileqq", "com.tencent.mobileqqi", "com.tencent.tim")

    fun isQqPackage(packageName: String?): Boolean = packageName in qqPackages

    fun parse(event: StatusBarNotification): QqNotificationMessage? {
        if (!isQqPackage(event.packageName)) return null
        if (event.notification == null) return null
        val extras = event.notification.extras ?: return null
        if (extras.getBoolean(Notification.EXTRA_GROUP_SUMMARY, false)) return null
        val sender = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val text = (extras.getCharSequence(Notification.EXTRA_TEXT)
            ?: extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT))?.toString()?.trim().orEmpty()
        if (sender.isEmpty() || text.isEmpty()) return null
        if (text.equals("你有一条新消息", ignoreCase = true) || text.equals("You have a new message", ignoreCase = true)) return null
        val reply = findReplyAction(event.notification)
        return QqNotificationMessage(
            eventId = "${event.packageName}|${event.key}|${event.postTime}|$sender|$text",
            packageName = event.packageName,
            sender = sender,
            message = text,
            timestamp = event.postTime,
            remoteInputSupported = reply != null,
            notificationKey = event.key
        )
    }

    fun findReplyAction(notification: Notification): Notification.Action? {
        for (action in notification.actions.orEmpty()) {
            if (action.remoteInputs.orEmpty().any { it.resultKey == "result_text" || it.resultKey == Notification.EXTRA_TEXT || it.resultKey == "input" }) {
                return action
            }
            if (action.remoteInputs.orEmpty().isNotEmpty()) return action
        }
        return null
    }
}
