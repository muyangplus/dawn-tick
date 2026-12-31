package com.dawntick.app.adapt

import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * 学校适配信息的来源验证：正式安装包附上，自己编译的没有密钥，不附。
 *
 * 约定见 docs/design/adapt.contract.md；密钥只在发布流程的打包步骤里给出，不写日志。
 */
class AdaptOrigin private constructor(
    /** `<版本>/<平台>` */
    private val from: String,
    private val key: ByteArray,
    val header: String,
) {
    /** 验证头的值：来源、时间、随机数、签名，以分号相连。 */
    fun sign(time: Long, nonce: String, body: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(body).toHex()
        val text = "give1\ndawn-tick/school\n$from\n$time\n$nonce\n$digest"
        val mac = Mac.getInstance(ALGORITHM)
        mac.init(SecretKeySpec(key, ALGORITHM))
        return "$from;$time;$nonce;${mac.doFinal(text.toByteArray(Charsets.UTF_8)).toHex()}"
    }

    companion object {
        private const val ALGORITHM = "HmacSHA256"
        private val HEX_KEY = Regex("[0-9a-f]{64}")

        /** 三项缺一项就返回 null。 */
        fun of(from: String, hexKey: String, header: String): AdaptOrigin? {
            if (from.isEmpty() || header.isEmpty() || !HEX_KEY.matches(hexKey)) return null
            val key = ByteArray(32) { hexKey.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
            return AdaptOrigin(from, key, header)
        }

        fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }
}
