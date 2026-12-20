package com.dsh.mobile

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "DshApp"

  /**
   * Returns the instance of the [ReactActivityDelegate].
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (savedInstanceState == null) {
      handleIncomingIntent(intent)
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleIncomingIntent(intent)
  }

  /**
   * 处理系统分享（SEND / SEND_MULTIPLE）与通知点击 intent。
   * 只做轻量入队，实际文件读取与业务跳转由 JS 侧通过 DshSystem 原生桥完成。
   */
  private fun handleIncomingIntent(intent: Intent?) {
    if (intent == null) return
    when (intent.action) {
      Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
        val payload = SharedIntentStore.enqueueFromIntent(applicationContext, intent)
        if (payload != null) {
          DshBridge.emit(DshSystemModule.EVENT_SHARE_RECEIVED, null)
        }
      }
      else -> {
        val click = NotificationClickStore.record(intent)
        if (click != null) {
          DshBridge.emit(
            DshSystemModule.EVENT_NOTIFICATION_OPENED,
            DshBridge.notificationClickMap(click),
          )
        }
      }
    }
  }
}
