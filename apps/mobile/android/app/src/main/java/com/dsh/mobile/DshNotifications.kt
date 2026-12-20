package com.dsh.mobile

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

object DshNotifications {
    const val ACTION_NOTIFICATION_CLICK = "com.dsh.mobile.action.NOTIFICATION_CLICK"
    const val EXTRA_NOTIFICATION_ID = "dsh_notification_id"
    const val EXTRA_NOTIFICATION_DATA = "dsh_notification_data"

    const val CHANNEL_DEFAULT = "dsh_default"
    const val CHANNEL_DOWNLOADS = "dsh_downloads"
    const val CHANNEL_KEEPALIVE = "dsh_keepalive"

    fun ensureChannel(
        context: Context,
        id: String,
        name: String,
        desc: String?,
        importance: Int = NotificationManager.IMPORTANCE_DEFAULT,
        vibrate: Boolean = true,
        sound: Boolean = true,
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (manager.getNotificationChannel(id) != null) return
            val channel = NotificationChannel(id, name, importance).apply {
                if (!desc.isNullOrBlank()) description = desc
                enableVibration(vibrate)
                if (!sound) setSound(null, null)
            }
            manager.createNotificationChannel(channel)
        }
    }

    fun ensureDefaultChannels(context: Context) {
        ensureChannel(context, CHANNEL_DEFAULT, "通用通知", "DSH 消息与状态提醒")
        ensureChannel(
            context,
            CHANNEL_DOWNLOADS,
            "下载",
            "文件下载完成与进度提示",
            importance = NotificationManager.IMPORTANCE_LOW,
            vibrate = false,
        )
        ensureChannel(
            context,
            CHANNEL_KEEPALIVE,
            "后台保活",
            "保持与 DSH 宿主连接时的常驻通知",
            importance = NotificationManager.IMPORTANCE_LOW,
            vibrate = false,
            sound = false,
        )
    }

    fun buildClickIntent(context: Context, notificationId: Int, dataJson: String?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            action = ACTION_NOTIFICATION_CLICK
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_NOTIFICATION_ID, notificationId)
            if (dataJson != null) {
                putExtra(EXTRA_NOTIFICATION_DATA, dataJson)
            }
        }
        return PendingIntent.getActivity(
            context,
            notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun show(
        context: Context,
        id: Int,
        channelId: String,
        title: String,
        body: String?,
        ongoing: Boolean = false,
        autoCancel: Boolean = true,
        dataJson: String? = null,
        silent: Boolean = false,
    ): Boolean {
        ensureChannel(context, channelId, channelId, null)
        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_dsh)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(ongoing)
            .setAutoCancel(autoCancel)
            .setPriority(if (silent) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(buildClickIntent(context, id, dataJson))
        if (!body.isNullOrBlank()) {
            builder.setStyle(NotificationCompat.BigTextStyle().bigText(body))
        }
        if (silent) {
            builder.setSilent(true)
        }
        return try {
            NotificationManagerCompat.from(context).notify(id, builder.build())
            true
        } catch (_: SecurityException) {
            false
        }
    }

    fun cancel(context: Context, id: Int) {
        try {
            NotificationManagerCompat.from(context).cancel(id)
        } catch (_: Throwable) {
        }
    }

    fun cancelAll(context: Context) {
        try {
            NotificationManagerCompat.from(context).cancelAll()
        } catch (_: Throwable) {
        }
    }
}
