package com.dawntick.app.install

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog
import com.dawntick.app.files.LocalFile
import com.dawntick.app.files.LocalFileException
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/**
 * 自动更新（I-03）收尾：把已下载的 APK 交给系统安装器。
 *
 * 边界：唤起安装器、未授权时跳本应用安装未知应用设置页、重启后复核留下的安装包、
 * 报告当前是否走 Wi-Fi；下载与版本比对都在 Web 层，本插件不发网络请求。
 *
 * 契约（插件名、方法名、返回字段）见 apps/web/src/lib/plugins.ts 与 apps/mobile/docs/plugins.contract.md。
 */
@CapacitorPlugin(name = "ApkInstaller")
class ApkInstallerPlugin : Plugin() {

    /**
     * 安装 `path` 指向的 APK。
     *
     * 返回 `opened: true` 表示已把安装界面交给系统；`opened: false` 且
     * `needsPermission: true` 表示已跳「安装未知应用」设置页，用户授权后需要重试一次。
     */
    @PluginMethod
    fun installApk(call: PluginCall) {
        val file = try {
            LocalFile.resolve(context, call.getString("path"))
        } catch (error: LocalFileException) {
            NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.installApk 安装包路径无效", error)
            call.reject(error.message ?: context.getString(R.string.file_path_invalid), error)
            return
        }
        val name = file.file.name
        if (!name.endsWith(APK_SUFFIX, ignoreCase = true)) {
            NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.installApk 不是 APK 文件 name=$name")
            call.reject(context.getString(R.string.install_not_apk))
            return
        }
        if (!canInstallPackages()) {
            if (openUnknownSourcesSettings()) {
                call.resolve(JSObject().put("opened", false).put("needsPermission", true))
            } else {
                NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.installApk 未获准安装应用，设置页也打不开")
                call.reject(context.getString(R.string.install_permission_needed))
            }
            return
        }
        val uri = try {
            file.contentUri(context)
        } catch (error: LocalFileException) {
            NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.installApk 安装包无法换成 content URI name=$name", error)
            call.reject(error.message ?: context.getString(R.string.file_path_invalid), error)
            return
        }
        val intent = Intent(Intent.ACTION_VIEW)
        intent.setDataAndType(uri, APK_MIME)
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        // 部分安装器只从 clipData 取授权：只挂在 data 上的读权限在 Android 7+ 容易被忽略。
        intent.clipData = ClipData.newRawUri("apk", uri)
        try {
            context.startActivity(intent)
            NativeLog.info(context, SCOPE, "ApkInstallerPlugin.installApk 已唤起系统安装器 name=$name")
            call.resolve(JSObject().put("opened", true))
        } catch (error: ActivityNotFoundException) {
            NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.installApk 没有能打开安装包的应用 name=$name", error)
            call.reject(context.getString(R.string.install_no_installer), error)
        }
    }

    /** 核对留下的 APK：文件不在、读不出或 SHA-256 不符都返回 `valid: false`。 */
    @PluginMethod
    fun verifyApk(call: PluginCall) {
        val expected = call.getString("sha256")?.trim()
        val path = call.getString("path")
        // 要读完整个安装包：不占用插件线程
        Thread {
            val valid = try {
                val file = LocalFile.resolve(context, path).file
                file.name.endsWith(APK_SUFFIX, ignoreCase = true) && sha256Of(file).equals(expected, ignoreCase = true)
            } catch (error: LocalFileException) {
                NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.verifyApk 找不到留下的安装包", error)
                false
            } catch (error: IOException) {
                NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.verifyApk 读取安装包失败", error)
                false
            }
            call.resolve(JSObject().put("valid", valid))
        }.start()
    }

    /** 默认网络走 Wi-Fi 或有线、且没有同时走移动数据时 `wifi: true`；读不到按 false。 */
    @PluginMethod
    fun downloadNetwork(call: PluginCall) {
        val wifi = try {
            val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val capabilities = manager?.getNetworkCapabilities(manager.activeNetwork)
            capabilities != null &&
                !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) &&
                (
                    capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                    )
        } catch (error: SecurityException) {
            NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.downloadNetwork 读取网络状态失败", error)
            false
        }
        call.resolve(JSObject().put("wifi", wifi))
    }

    private fun sha256Of(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    /** Android 8.0+ 按应用授权「安装未知应用」；更早版本是全局开关，直接放行。 */
    private fun canInstallPackages(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
        return context.packageManager.canRequestPackageInstalls()
    }

    /** 跳本应用的「安装未知应用」开关页；个别 ROM 没有这个页面时退到应用详情页。 */
    private fun openUnknownSourcesSettings(): Boolean {
        val packageUri = Uri.parse("package:" + context.packageName)
        val candidates = listOf(
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri),
        )
        for (intent in candidates) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                context.startActivity(intent)
                NativeLog.info(context, SCOPE, "ApkInstallerPlugin.openUnknownSourcesSettings 已打开设置页 page=${intent.action}")
                return true
            } catch (error: ActivityNotFoundException) {
                // 换下一个候选页
                NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.openUnknownSourcesSettings 系统没有该设置页 page=${intent.action}", error)
            } catch (error: SecurityException) {
                // 个别 ROM 把设置页也锁了，继续试
                NativeLog.warn(context, SCOPE, "ApkInstallerPlugin.openUnknownSourcesSettings 设置页拒绝打开 page=${intent.action}", error)
            }
        }
        return false
    }

    companion object {
        private const val SCOPE = "update"
        private const val APK_SUFFIX = ".apk"
        private const val APK_MIME = "application/vnd.android.package-archive"
    }
}
