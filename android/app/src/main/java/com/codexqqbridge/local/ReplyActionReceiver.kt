package com.codexqqbridge.local

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ReplyActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // All WhatsApp/QQ replies require explicit confirmation in MainActivity or notification UI.
        // This receiver intentionally performs no background reply action.
    }
}
