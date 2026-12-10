package app.paneferry.rn

import java.security.SecureRandom

/** Pure pairing helpers, kept testable outside the networking and UI code. */
object FerryProtocol {
  fun randomSecret(): String {
    val bytes = ByteArray(32)
    SecureRandom().nextBytes(bytes)
    return bytes.joinToString("") { "%02x".format(it) }
  }

  fun proof(handle: String, challenge: String, secret: String, serverPin: String, phonePin: String): String {
    val hash = sha256Hex("$handle|$challenge|$secret|$serverPin|$phonePin".toByteArray())
    return hash.take(9).uppercase().chunked(3).joinToString(" ")
  }
}
