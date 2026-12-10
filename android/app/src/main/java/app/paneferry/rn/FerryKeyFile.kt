package app.paneferry.rn

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Encrypts the software EC private key at rest with a non-exportable Keystore AES key. */
object FerryKeyFile {
  private const val VERSION = 1
  private const val KEYSTORE = "AndroidKeyStore"

  fun read(context: Context, slot: String): ByteArray {
    val raw = file(context, slot).readBytes()
    if (raw.isEmpty()) throw IllegalStateException("设备私钥不可用")
    if (raw[0].toInt() != VERSION) return raw // legacy plaintext PKCS#8
    val ivLength = raw[1].toInt()
    if (ivLength <= 0 || raw.size <= 2 + ivLength) throw IllegalStateException("设备私钥不可用")
    val iv = raw.copyOfRange(2, 2 + ivLength)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, wrappingKey(context, slot), GCMParameterSpec(128, iv))
    return cipher.doFinal(raw, 2 + ivLength, raw.size - 2 - ivLength)
  }

  fun write(context: Context, slot: String, pkcs8: ByteArray) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, wrappingKey(context, slot))
    val iv = cipher.iv
    val ciphertext = cipher.doFinal(pkcs8)
    val out = ByteArray(2 + iv.size + ciphertext.size)
    out[0] = VERSION.toByte()
    out[1] = iv.size.toByte()
    iv.copyInto(out, 2)
    ciphertext.copyInto(out, 2 + iv.size)
    file(context, slot).writeBytes(out)
  }

  fun delete(context: Context, slot: String) {
    file(context, slot).delete()
    try {
      KeyStore.getInstance(KEYSTORE).apply { load(null) }.deleteEntry(alias(slot))
    } catch (_: Exception) {
    }
  }

  private fun file(context: Context, slot: String): File {
    val dir = File(context.filesDir, "identities").apply { mkdirs() }
    return File(dir, slot + ".key")
  }

  private fun alias(slot: String): String = "PaneFerryRN.wrap." + slot

  private fun wrappingKey(context: Context, slot: String): SecretKey {
    val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    val name = alias(slot)
    (store.getKey(name, null) as? SecretKey)?.let {
      return it
    }
    val generator =
      KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
    generator.init(
      KeyGenParameterSpec.Builder(
          name,
          KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    )
    return generator.generateKey()
  }
}
