package com.dsh.mobile.keepalive

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.dsh.mobile.DshNotifications
import com.dsh.mobile.R

/**
 * 后台保活前台服务（dataSync 类型）。默认不启动，只在 JS 明确调用 startKeepAlive 后运行。
 */
class KeepAliveService : Service() {

    companion object {
        const val ACTION_START = "com.dsh.mobile.action.KEEP_ALIVE_START"
        const val ACTION_STOP = "com.dsh.mobile.action.KEEP_ALIVE_STOP"
        const val EXTRA_TITLE = "dsh_keepalive_title"
        const val EXTRA_BODY = "dsh_keepalive_body"
        const val NOTIFICATION_ID = 9001

        @Volatile
        @JvmStatic
        var running: Boolean = false
            private set

        fun start(context: Context, title: String?, body: String?) {
            val intent = Intent(context, KeepAliveService::class.java).apply {
                action = ACTION_START
                if (!title.isNullOrBlank()) putExtra(EXTRA_TITLE, title)
                if (!body.isNullOrBlank()) putExtra(EXTRA_BODY, body)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, KeepAliveService::class.java))
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            running = false
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() }
            ?: "AI-HUB 正在保持连接"
        val body = intent?.getStringExtra(EXTRA_BODY)?.takeIf { it.isNotBlank() }
            ?: "后台保持与宿主的连接；可在应用设置中关闭"

        DshNotifications.ensureChannel(
            this,
            DshNotifications.CHANNEL_KEEPALIVE,
            "后台保活",
            "保持与 DSH 宿主连接时的常驻通知",
            importance = NotificationManager.IMPORTANCE_LOW,
            vibrate = false,
            sound = false,
        )

        val notification = NotificationCompat.Builder(this, DshNotifications.CHANNEL_KEEPALIVE)
            .setSmallIcon(R.drawable.ic_stat_dsh)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(
                DshNotifications.buildClickIntent(this, NOTIFICATION_ID, "{\"type\":\"keepalive\"}"),
            )
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        running = true
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        super.onDestroy()
    }
}
