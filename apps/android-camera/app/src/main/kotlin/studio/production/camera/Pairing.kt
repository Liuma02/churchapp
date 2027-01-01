package studio.production.camera

import android.content.Context
import org.json.JSONObject
import java.net.URI

/** Where a computer is, and the one-time code it showed. Read from the QR code or from the USB link. */
data class Invitation(val host: String, val port: Int, val token: String?, val fingerprint: String?) {
    val cable: Boolean get() = host == "localhost"

    companion object {
        /** `https://<address>:<port>/#t=<code>&f=<key fingerprint>`, or the same with `productionstudio://localhost` over USB. */
        fun parse(text: String): Invitation? {
            val uri = try { URI(text) } catch (_: Exception) { return null }
            val cable = uri.scheme == "productionstudio" && uri.host == "localhost"
            if (!cable && uri.scheme != "https") return null
            val host = uri.host ?: return null
            if (uri.port !in 1..65535) return null
            val parts = (uri.fragment ?: "").split('&').mapNotNull { val (k, v) = it.split('=', limit = 2).takeIf { p -> p.size == 2 } ?: return@mapNotNull null; k to v }.toMap()
            val token = parts["t"]?.takeIf { it.matches(Regex("[A-Za-z0-9_-]{10,100}")) }
            val fingerprint = parts["f"]?.takeIf { it.matches(Regex("[0-9a-f]{64}")) }
            // Without the fingerprint there would be no way to tell the right computer from another one.
            if (!cable && fingerprint == null) return null
            return Invitation(host, uri.port, token, fingerprint)
        }
    }
}

/** What the phone remembers after pairing. */
data class Pairing(val computer: String, val phoneId: Int, val secret: String, val host: String, val port: Int, val fingerprint: String?) {
    val cable: Boolean get() = host == "localhost"
    val credentials: String get() = "Bearer $phoneId.$secret"
    fun toJson(): String = JSONObject().put("computer", computer).put("phoneId", phoneId).put("secret", secret).put("host", host).put("port", port).put("fingerprint", fingerprint ?: JSONObject.NULL).toString()

    companion object {
        fun fromJson(text: String): Pairing? = try {
            JSONObject(text).let { Pairing(it.getString("computer"), it.getInt("phoneId"), it.getString("secret"), it.getString("host"), it.getInt("port"), if (it.isNull("fingerprint")) null else it.getString("fingerprint")) }
        } catch (_: Exception) { null }
    }
}

data class Choices(val cameraId: String? = null, val width: Int = 1280, val height: Int = 720, val frameRate: Int = 30)

/** Kept in the app's private storage, which other apps cannot read and Android does not back up. */
class Store(context: Context) {
    private val prefs = context.getSharedPreferences("camera", Context.MODE_PRIVATE)
    var pairing: Pairing?
        get() = prefs.getString("pairing", null)?.let(Pairing::fromJson)
        set(value) = prefs.edit().putString("pairing", value?.toJson()).apply()
    var microphone: Boolean
        get() = prefs.getBoolean("microphone", true)
        set(value) = prefs.edit().putBoolean("microphone", value).apply()
    var choices: Choices
        get() = Choices(prefs.getString("cameraId", null), prefs.getInt("width", 1280), prefs.getInt("height", 720), prefs.getInt("frameRate", 30))
        set(value) = prefs.edit().putString("cameraId", value.cameraId).putInt("width", value.width).putInt("height", value.height).putInt("frameRate", value.frameRate).apply()
}
