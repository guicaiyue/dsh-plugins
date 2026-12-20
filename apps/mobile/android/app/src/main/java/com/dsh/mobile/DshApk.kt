package com.dsh.mobile

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import java.io.File
import java.security.MessageDigest

data class ApkArchiveInfo(
    val packageName: String?,
    val versionCode: Long?,
    val versionName: String?,
    val signerSha256: List<String>,
)

object DshApk {
    @Suppress("DEPRECATION")
    fun readArchiveInfo(context: Context, apkFile: File): ApkArchiveInfo {
        val packageManager = context.packageManager
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            PackageManager.GET_SIGNATURES
        }
        val info: PackageInfo = try {
            packageManager.getPackageArchiveInfo(apkFile.absolutePath, flags)
        } catch (_: Throwable) {
            null
        } ?: return ApkArchiveInfo(null, null, null, emptyList())

        val appInfo = info.applicationInfo
        if (appInfo != null) {
            appInfo.sourceDir = apkFile.absolutePath
            appInfo.publicSourceDir = apkFile.absolutePath
        }

        val signers = LinkedHashSet<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = info.signingInfo
            if (signingInfo != null) {
                val signatures = if (signingInfo.hasMultipleSigners()) {
                    signingInfo.apkContentsSigners
                } else {
                    signingInfo.signingCertificateHistory
                }
                if (signatures != null) {
                    for (signature in signatures) {
                        val digest = MessageDigest.getInstance("SHA-256")
                            .digest(signature.toByteArray())
                        signers.add(DshFiles.hex(digest))
                    }
                }
            }
        } else {
            val signatures = info.signatures
            if (signatures != null) {
                for (signature in signatures) {
                    val digest = MessageDigest.getInstance("SHA-256")
                        .digest(signature.toByteArray())
                    signers.add(DshFiles.hex(digest))
                }
            }
        }

        val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            info.versionCode.toLong()
        }
        return ApkArchiveInfo(
            packageName = info.packageName,
            versionCode = versionCode,
            versionName = info.versionName,
            signerSha256 = signers.toList(),
        )
    }
}
