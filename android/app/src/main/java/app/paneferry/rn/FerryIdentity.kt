package app.paneferry.rn

import android.content.Context
import java.io.ByteArrayInputStream
import java.io.File
import java.math.BigInteger
import java.net.Socket
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Principal
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import javax.net.ssl.SSLContext
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509TrustManager

/**
 * A per-pairing EC identity. The private key lives in app-private storage because Android
 * Keystore EC keys reject the SHA-384/512 digests TLS 1.3 can request during CertificateVerify.
 * shortcut: software key in the sandbox; move to Keystore when TLS digest compatibility is solved.
 */
class FerryIdentity private constructor(
  val privateKey: PrivateKey,
  val certificate: X509Certificate,
  val fingerprint: String,
) {
  fun sslContext(pin: String?): Pair<SSLContext, FerryTrustManager> {
    val trust = FerryTrustManager(pin)
    val keyManager = FerryKeyManager(privateKey, arrayOf(certificate))
    val context = SSLContext.getInstance("TLS")
    context.init(arrayOf(keyManager), arrayOf(trust), SecureRandom())
    return context to trust
  }

  companion object {
    fun open(context: Context, slot: String): FerryIdentity {
      require(Regex("^[0-9a-fA-F-]{36}$").matches(slot)) { "设备身份无效" }
      val dir = File(context.filesDir, "identities").apply { mkdirs() }
      val certFile = File(dir, slot + ".der")
      val stored = try { FerryKeyFile.read(context, slot) } catch (_: Exception) { null }
      if (stored != null && certFile.exists()) {
        val key =
          KeyFactory.getInstance("EC")
            .generatePrivate(PKCS8EncodedKeySpec(stored))
        val cert = readCertificate(certFile.readBytes())
        return FerryIdentity(key, cert, sha256Hex(cert.encoded))
      }
      FerryKeyFile.delete(context, slot)
      certFile.delete()
      val generator = KeyPairGenerator.getInstance("EC")
      generator.initialize(ECGenParameterSpec("secp256r1"))
      val pair = generator.generateKeyPair()
      val der = certificate(pair.private as PrivateKey, pair.public as ECPublicKey)
      FerryKeyFile.write(context, slot, pair.private.encoded)
      certFile.writeBytes(der)
      val cert = readCertificate(der)
      return FerryIdentity(pair.private, cert, sha256Hex(der))
    }

    fun remove(context: Context, slot: String) {
      FerryKeyFile.delete(context, slot)
      File(context.filesDir, "identities/" + slot + ".der").delete()
    }

    private fun readCertificate(der: ByteArray): X509Certificate =
      CertificateFactory.getInstance("X.509")
        .generateCertificate(ByteArrayInputStream(der)) as X509Certificate

    private fun certificate(privateKey: PrivateKey, publicKey: ECPublicKey): ByteArray {
      val point = ByteArray(65)
      point[0] = 4
      fixed32(publicKey.w.affineX).copyInto(point, 1)
      fixed32(publicKey.w.affineY).copyInto(point, 33)
      val sigAlg = seq(oid(0x2a, 0x86, 0x48, 0xce, 0x3d, 4, 3, 2))
      val pubAlg =
        seq(oid(0x2a, 0x86, 0x48, 0xce, 0x3d, 2, 1), oid(0x2a, 0x86, 0x48, 0xce, 0x3d, 3, 1, 7))
      val name = seq(der(0x31, seq(oid(0x55, 4, 3), der(0x0c, "PaneFerry Android".toByteArray()))))
      val format = SimpleDateFormat("yyyyMMddHHmmss'Z'", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("UTC")
      }
      val now = System.currentTimeMillis()
      val dates =
        seq(
          der(0x18, format.format(Date(now - 86_400_000L)).toByteArray()),
          der(0x18, format.format(Date(now + 86_400_000L * 365 * 5)).toByteArray()),
        )
      val serial = byteArrayOf(1) + sha256(point).copyOf(15)
      val spki = seq(pubAlg, der(0x03, byteArrayOf(0) + point))
      val tbs =
        seq(
          der(0xa0, der(0x02, byteArrayOf(2))),
          der(0x02, serial),
          sigAlg,
          name,
          dates,
          name,
          spki,
        )
      val signer = Signature.getInstance("SHA256withECDSA")
      signer.initSign(privateKey)
      signer.update(tbs)
      return seq(tbs, sigAlg, der(0x03, byteArrayOf(0) + signer.sign()))
    }

    private fun fixed32(value: BigInteger): ByteArray {
      val raw = value.toByteArray()
      val out = ByteArray(32)
      val start = maxOf(0, raw.size - 32)
      raw.copyInto(out, 32 - (raw.size - start), start, raw.size)
      return out
    }

    private fun der(tag: Int, value: ByteArray): ByteArray =
      byteArrayOf(tag.toByte()) + length(value.size) + value

    private fun length(size: Int): ByteArray {
      if (size < 128) return byteArrayOf(size.toByte())
      var value = size
      val bytes = ArrayList<Byte>()
      while (value > 0) {
        bytes.add(0, (value and 0xff).toByte())
        value = value ushr 8
      }
      return byteArrayOf((0x80 or bytes.size).toByte()) + bytes.toByteArray()
    }

    private fun seq(vararg parts: ByteArray): ByteArray {
      val body = ByteArray(parts.sumOf { it.size })
      var at = 0
      for (part in parts) {
        part.copyInto(body, at)
        at += part.size
      }
      return der(0x30, body)
    }

    private fun oid(vararg bytes: Int): ByteArray =
      der(0x06, ByteArray(bytes.size) { bytes[it].toByte() })
  }
}

private class FerryKeyManager(
  private val key: PrivateKey,
  private val chain: Array<X509Certificate>,
) : X509ExtendedKeyManager() {
  private val alias = "ferry"

  override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?): Array<String> =
    arrayOf(alias)

  override fun chooseClientAlias(
    keyType: Array<out String>?,
    issuers: Array<out Principal>?,
    socket: Socket?,
  ): String = alias

  override fun chooseEngineClientAlias(
    keyType: Array<out String>?,
    issuers: Array<out Principal>?,
    engine: javax.net.ssl.SSLEngine?,
  ): String = alias

  override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? =
    null

  override fun chooseServerAlias(
    keyType: String?,
    issuers: Array<out Principal>?,
    socket: Socket?,
  ): String? = null

  override fun chooseEngineServerAlias(
    keyType: String?,
    issuers: Array<out Principal>?,
    engine: javax.net.ssl.SSLEngine?,
  ): String? = null

  override fun getCertificateChain(alias: String?): Array<X509Certificate>? =
    if (alias == this.alias) chain.clone() else null

  override fun getPrivateKey(alias: String?): PrivateKey? = if (alias == this.alias) key else null
}

/** Pins the Mac leaf certificate. An empty pin accepts the first certificate (pairing). */
class FerryTrustManager(private val pin: String?) : X509TrustManager {
  private val lock = Any()
  @Volatile var observed: String? = null
    private set

  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}

  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
    val leaf = chain?.firstOrNull() ?: throw java.security.cert.CertificateException("服务器证书缺失")
    leaf.checkValidity()
    val actual = sha256Hex(leaf.encoded)
    synchronized(lock) {
      if (!pin.isNullOrEmpty() && pin != actual) {
        throw java.security.cert.CertificateException("Mac 证书不匹配")
      }
      val previous = observed
      if (previous != null && previous != actual) {
        throw java.security.cert.CertificateException("Mac 证书已更改")
      }
      observed = actual
    }
  }

  override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

fun sha256(data: ByteArray): ByteArray =
  java.security.MessageDigest.getInstance("SHA-256").digest(data)

fun sha256Hex(data: ByteArray): String = sha256(data).joinToString("") { "%02x".format(it) }
