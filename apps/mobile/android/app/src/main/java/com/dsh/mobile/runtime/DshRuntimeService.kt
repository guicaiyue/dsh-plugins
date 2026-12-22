package com.dsh.mobile.runtime

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.dsh.mobile.DshNotifications
import com.dsh.mobile.R

/**
 * 本机 DSH 引擎的前台服务（`specialUse` 类型）。
 *
 * 作用：让「手机上跑着一个常驻的 Linux 用户态 + Node 服务器」这件事对系统可见，
 * 拿 partial wake lock 避免深睡杀进程，并给用户一个可停的常驻通知。
 *
 * - 只由 [DshRuntimeManager] 在引擎进程起来之后启动；引擎退出/停止时关闭；
 * - 通知动作「停止」→ 后台线程调用 [DshRuntimeManager.stop]，避免主线程被杀进程链阻塞；
 * - 系统重启服务（intent 为 null）而引擎进程已经不在时，直接收摊。
 */
class DshRuntimeService : Service() {

    companion object {
        const val ACTION_START = "com.dsh.mobile.action.RUNTIME_START"
        const val ACTION_STOP = "com.dsh.mobile.action.RUNTIME_STOP"
        const val NOTIFICATION_ID = 9101
        const val CHANNEL_RUNTIME = "dsh_runtime"
        private const val WAKE_LOCK_TAG = "dsh:local-runtime"

        fun start(context: Context) {
            val intent = Intent(context, DshRuntimeService::class.java).setAction(ACTION_START)
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (_: Throwable) {
                // Android 12+ 后台启动前台服务受限；引擎进程仍在跑，只是没有常驻通知。
            }
        }

        fun stop(context: Context) {
            try {
                context.stopService(Intent(context, DshRuntimeService::class.java))
            } catch (_: Throwable) {
            }
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        DshRuntimeManager.attach(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                teardown(startId)
                Thread {
                    try {
                        DshRuntimeManager.stop()
                    } catch (_: Throwable) {
                    }
                }.apply {
                    name = "dsh-runtime-service-stop"
                    isDaemon = true
                    start()
                }
                return START_NOT_STICKY
            }
            ACTION_START -> {
                if (!DshRuntimeManager.shouldHoldService()) {
                    // 引擎还没起（或被系统单独重启）：没有需要保活的对象。
                    teardown(startId)
                    return START_NOT_STICKY
                }
                startForegroundCompat()
                acquireWakeLock()
                return START_STICKY
            }
            null -> {
                if (!DshRuntimeManager.shouldHoldService()) {
                    teardown(startId)
                    return START_NOT_STICKY
                }
                startForegroundCompat()
                acquireWakeLock()
                return START_STICKY
            }
            else -> {
                if (!DshRuntimeManager.shouldHoldService()) {
                    teardown(startId)
                    return START_NOT_STICKY
                }
                startForegroundCompat()
                acquireWakeLock()
                return START_STICKY
            }
        }
    }

    private fun startForegroundCompat() {
        DshNotifications.ensureChannel(
            this,
            CHANNEL_RUNTIME,
            "本机引擎",
            "在本机运行 DSH 引擎时的常驻通知",
            importance = NotificationManager.IMPORTANCE_LOW,
            vibrate = false,
            sound = false,
        )
        val stopIntent = Intent(this, DshRuntimeService::class.java).setAction(ACTION_STOP)
        val stopPending = android.app.PendingIntent.getService(
            this,
            2,
            stopIntent,
            android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, CHANNEL_RUNTIME)
            .setSmallIcon(R.drawable.ic_stat_dsh)
            .setContentTitle("DSH 本机引擎运行中")
            .setContentText("本机 Web 界面运行在 127.0.0.1；点「停止」可结束")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(R.drawable.ic_stat_dsh, "停止", stopPending)
            .setContentIntent(DshNotifications.buildClickIntent(this, NOTIFICATION_ID, "{\"type\":\"runtime\"}"))
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // API 34+ 必须显式声明类型；清单里声明的是 specialUse。
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        try {
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            val lock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
            lock.setReferenceCounted(false)
            lock.acquire()
            wakeLock = lock
        } catch (_: Throwable) {
            // 没有 WAKE_LOCK 权限或被系统拒绝：服务仍然可用，只是会跟系统调度。
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Throwable) {
        }
        wakeLock = null
    }

    private fun teardown(startId: Int) {
        releaseWakeLock()
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Throwable) {
        }
        DshNotifications.cancel(this, NOTIFICATION_ID)
        stopSelf(startId)
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }
}
