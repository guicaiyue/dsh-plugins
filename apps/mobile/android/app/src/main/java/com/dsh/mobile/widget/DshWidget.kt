package com.dsh.mobile.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.dsh.mobile.MainActivity
import com.dsh.mobile.R
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object WidgetStore {
    private const val PREFS = "dsh_widget"
    private const val KEY_DATA = "data"

    fun save(context: Context, data: JSONObject) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_DATA, data.toString())
            .apply()
    }

    fun load(context: Context): JSONObject? {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_DATA, null) ?: return null
        return try {
            JSONObject(raw)
        } catch (_: Throwable) {
            null
        }
    }
}

object DshWidgetRenderer {
    fun updateAll(context: Context) {
        val manager = AppWidgetManager.getInstance(context) ?: return
        val component = ComponentName(context, DshWidgetProvider::class.java)
        val ids = manager.getAppWidgetIds(component)
        if (ids == null || ids.isEmpty()) return
        val views = buildViews(context)
        for (id in ids) {
            manager.updateAppWidget(id, views)
        }
    }

    private fun buildViews(context: Context): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.dsh_widget)
        val data = WidgetStore.load(context)
        val offline = data?.optBoolean("offline", false) ?: true
        val host = data?.optString("host", "").orEmpty().trim()
        val session = data?.optString("session", "").orEmpty().trim()
        val status = data?.optString("status", "").orEmpty().trim()
        val updatedAt = data?.optLong("updatedAt", 0L) ?: 0L

        views.setTextViewText(R.id.widget_title, context.getString(R.string.dsh_widget_title))
        views.setTextViewText(
            R.id.widget_host,
            when {
                host.isNotEmpty() -> "宿主：$host"
                offline -> context.getString(R.string.dsh_widget_offline_host)
                else -> "宿主：已连接"
            },
        )
        views.setTextViewText(
            R.id.widget_session,
            when {
                session.isNotEmpty() -> "会话：$session"
                offline -> context.getString(R.string.dsh_widget_offline_session)
                else -> "会话：暂无活跃会话"
            },
        )
        val statusText = when {
            offline -> status.ifEmpty { context.getString(R.string.dsh_widget_offline_status) }
            updatedAt > 0L -> {
                val time = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault()).format(Date(updatedAt))
                val prefix = status.ifEmpty { "在线" }
                "$prefix · $time"
            }
            else -> status.ifEmpty { "在线" }
        }
        views.setTextViewText(R.id.widget_status, statusText)

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pending = PendingIntent.getActivity(
            context,
            1001,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        views.setOnClickPendingIntent(R.id.widget_root, pending)
        return views
    }
}

class DshWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        DshWidgetRenderer.updateAll(context)
    }

    override fun onEnabled(context: Context) {
        DshWidgetRenderer.updateAll(context)
    }
}

class WidgetBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
            DshWidgetRenderer.updateAll(context)
        }
    }
}
