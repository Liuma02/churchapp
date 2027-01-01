package studio.production.camera

import android.annotation.SuppressLint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

/** The computer does not know this phone, or the code has been used. Trying again will not help. */
class Refused(message: String) : IOException(message)

fun fingerprint(key: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(key).joinToString("") { "%02x".format(it) }

/** Trusts one computer only: the one whose key fingerprint was in the code that was scanned. */
@SuppressLint("CustomX509TrustManager")
class PinnedTrust(private val expected: String) : X509TrustManager {
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
        val certificate = chain.firstOrNull() ?: throw CertificateException("No certificate")
        if (fingerprint(certificate.publicKey.encoded) != expected) throw CertificateException("This is not the computer the phone was paired with.")
        certificate.checkValidity()
    }
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = throw CertificateException("Not used")
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

class Api(host: String, port: Int, fingerprint: String?) {
    private val base = "${if (fingerprint == null) "http" else "https"}://$host:$port"
    val socketAddress = "ws://$host:$port/usb"
    val client: OkHttpClient = OkHttpClient.Builder().connectTimeout(5, TimeUnit.SECONDS).callTimeout(15, TimeUnit.SECONDS).apply {
        if (fingerprint != null) {
            val trust = PinnedTrust(fingerprint)
            val context = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), SecureRandom()) }
            sslSocketFactory(context.socketFactory, trust)
            // The key itself has been checked, which says more than the name in the certificate.
            hostnameVerifier { _, _ -> true }
        }
    }.build()

    suspend fun post(path: String, body: JSONObject, credentials: String? = null): JSONObject = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(base + path).post(body.toString().toRequestBody("application/json".toMediaType()))
        if (credentials != null) request.header("Authorization", credentials)
        client.newCall(request.build()).execute().use { response ->
            val reply = try { JSONObject(response.body.string()) } catch (_: Exception) { JSONObject() }
            val problem = reply.optString("error").ifEmpty { "The computer answered ${response.code}" }
            if (response.code == 401 || response.code == 403) throw Refused(problem)
            if (!response.isSuccessful) throw IOException(problem)
            reply
        }
    }
}
