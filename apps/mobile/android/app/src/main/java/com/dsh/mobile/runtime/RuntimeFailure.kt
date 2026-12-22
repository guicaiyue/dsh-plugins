package com.dsh.mobile.runtime

/**
 * 本机运行时（local DSH engine）的失败类型。
 *
 * [code] 直接作为 React Native Promise 的 reject code 透传给 JS（见
 * `apps/mobile/src/native/runtime/index.ts`），因此取值必须稳定：
 *  - E_RUNTIME_NOT_PACKAGED：APK 里没有 `assets/runtime/<target-id>/` 资产
 *  - E_RUNTIME_INSTALL / E_RUNTIME_EXTRACT：安装、校验、解包失败
 *  - E_RUNTIME_START / E_RUNTIME_TIMEOUT / E_RUNTIME_HEALTH：内核进程启动阶段失败
 *  - E_RUNTIME_STOP / E_RUNTIME_WIPE：停止、清理失败
 *  - E_RUNTIME_BUSY：重复的互斥操作
 */
class RuntimeFailure(
    val code: String,
    message: String,
    cause: Throwable? = null,
) : Exception(message, cause)

object RuntimeErrorCodes {
    const val NOT_PACKAGED = "E_RUNTIME_NOT_PACKAGED"
    const val INSTALL = "E_RUNTIME_INSTALL"
    const val EXTRACT = "E_RUNTIME_EXTRACT"
    const val START = "E_RUNTIME_START"
    const val TIMEOUT = "E_RUNTIME_TIMEOUT"
    const val HEALTH = "E_RUNTIME_HEALTH"
    const val STOP = "E_RUNTIME_STOP"
    const val WIPE = "E_RUNTIME_WIPE"
    const val BUSY = "E_RUNTIME_BUSY"
}
