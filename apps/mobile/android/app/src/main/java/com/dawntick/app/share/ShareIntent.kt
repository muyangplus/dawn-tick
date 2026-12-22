package com.dawntick.app.share

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.IntentCompat

/** 从其他应用收到的内容：一个文件，或一段文字。 */
internal sealed interface IncomingShare {
    class Stream(val source: Uri, val mimeType: String?) : IncomingShare

    class Text(val content: String) : IncomingShare
}

/** 解析「分享到晓刻」与「用晓刻打开」的 Intent；动作与类型见 AndroidManifest.xml 的 intent-filter。 */
internal object ShareIntent {
    /**
     * 取出分享内容并把 Intent 还原成普通启动，避免 Activity 重建时重复处理；
     * 从最近任务恢复的旧 Intent 不算。
     */
    fun takeFrom(context: Context, intent: Intent?): IncomingShare? {
        if (intent == null || !isShare(intent)) return null
        val share = if (isFromHistory(intent)) null else parse(context, intent)
        discard(intent)
        return share
    }

    /** 进程被回收后重建时，系统会带回最初的 Intent：分享已经处理过，去掉。 */
    @JvmStatic
    fun discard(intent: Intent?) {
        if (intent == null || !isShare(intent)) return
        intent.action = Intent.ACTION_MAIN
        intent.setDataAndType(null, null)
        intent.removeExtra(Intent.EXTRA_STREAM)
        intent.removeExtra(Intent.EXTRA_TEXT)
    }

    private fun isShare(intent: Intent): Boolean =
        intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_VIEW

    private fun isFromHistory(intent: Intent): Boolean =
        intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0

    private fun parse(context: Context, intent: Intent): IncomingShare? {
        val source = if (intent.action == Intent.ACTION_VIEW) {
            intent.data
        } else {
            IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
        }
        if (source != null) {
            return if (isForeignContent(context, source)) IncomingShare.Stream(source, intent.type) else null
        }
        val content = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        return if (content.isNullOrBlank()) null else IncomingShare.Text(content)
    }

    /** 只读别的应用授权的 content 地址：本应用的提供方与 `file://` 一律不读，防止借分享取走私有文件。 */
    private fun isForeignContent(context: Context, source: Uri): Boolean {
        val owner = source.authority?.substringAfterLast('@') ?: return false
        val own = owner == context.packageName || owner.startsWith(context.packageName + ".")
        return source.scheme == "content" && !own
    }
}
