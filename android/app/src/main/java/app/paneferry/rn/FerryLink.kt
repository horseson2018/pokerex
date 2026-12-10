package app.paneferry.rn

import android.os.Build
import java.io.IOException
import java.security.SecureRandom
import java.util.concurrent.TimeUnit
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject

/** One mTLS connection to a Mac. JSON in, JSON out: the wire format is shared with the iOS client. */
class FerryLink(context: android.content.Context, address: String, pin: String?, slot: String) {
  private val identity = FerryIdentity.open(context, slot)
  private val ssl = identity.sslContext(pin)

  private val client =
    OkHttpClient.Builder()
      .sslSocketFactory(ssl.first.socketFactory, ssl.second)
      // The pin is a certificate fingerprint, stricter than a hostname check.
      .hostnameVerifier { _, _ -> true }
      .connectTimeout(12, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      .writeTimeout(30, TimeUnit.SECONDS)
      .callTimeout(30, TimeUnit.SECONDS)
      .retryOnConnectionFailure(false)
      .build()

  private val base: HttpUrl =
    (address.toHttpUrlOrNull() ?: throw IllegalArgumentException("Mac 地址无效")).also {
      require(it.scheme == "https") { "Mac 地址无效" }
      require(it.username.isEmpty() && it.password.isEmpty()) { "Mac 地址无效" }
    }

  val peerPin: String? get() = ssl.second.observed

  fun post(path: String, data: JSONObject): JSONObject {
    val body = data.toString().toRequestBody("application/json".toMediaType())
    val request =
      Request.Builder().url(base.newBuilder().addPathSegments(path).build()).post(body).build()
    try {
      client.newCall(request).execute().use { response ->
        val text = response.body?.string().orEmpty()
        val objectValue =
          try {
            JSONObject(text)
          } catch (_: Exception) {
            throw IllegalStateException("Mac 返回了无效回执")
          }
        if (!response.isSuccessful) {
          throw IllegalStateException(objectValue.optString("error", "Mac 返回了错误"))
        }
        return objectValue
      }
    } catch (error: IOException) {
      throw IOException("NETWORK " + (error.message ?: "连接失败"), error)
    }
  }

  fun pair(token: String): JSONObject {
    val secret = randomSecret()
    val start =
      post(
        "pair/start",
        JSONObject()
          .put("name", Build.MODEL ?: "Android")
          .put("token", token)
          .put("commit", sha256Hex(secret.toByteArray())),
      )
    val pin = peerPin ?: throw IllegalStateException("Mac 证书不可用")
    val handle = start.optString("handle")
    if (start.optString("pin") != pin || handle.isEmpty()) {
      throw IllegalStateException("Mac 证书不匹配")
    }
    val code =
      pairProof(
        handle,
        start.optString("nonce"),
        secret,
        pin,
        identity.fingerprint,
      )
    val revealed = post("pair/reveal", JSONObject().put("handle", handle).put("secret", secret))
    if (revealed.optString("code") != code) throw IllegalStateException("两端校验码不一致")
    return JSONObject()
      .put("handle", handle)
      .put("code", code)
      .put("mac", start.optString("mac"))
      .put("pin", pin)
  }

  private fun pairProof(
    handle: String,
    challenge: String,
    secret: String,
    serverPin: String,
    phonePin: String,
  ): String {
    val hash = sha256Hex("$handle|$challenge|$secret|$serverPin|$phonePin".toByteArray())
    return hash.take(9).uppercase().chunked(3).joinToString(" ")
  }

  private fun randomSecret(): String {
    val bytes = ByteArray(32)
    SecureRandom().nextBytes(bytes)
    return bytes.joinToString("") { "%02x".format(it) }
  }

}
