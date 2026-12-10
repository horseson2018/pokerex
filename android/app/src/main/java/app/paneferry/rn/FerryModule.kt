package app.paneferry.rn

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import androidx.fragment.app.FragmentActivity
import com.facebook.fbreact.specs.NativeFerrySpec
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanIntentResult
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

@ReactModule(name = NativeFerrySpec.NAME)
class FerryModule(private val reactContext: ReactApplicationContext) :
  NativeFerrySpec(reactContext), ActivityEventListener {

  private val io = Executors.newSingleThreadExecutor()
  private val net = Executors.newCachedThreadPool()
  private val storage = FerryStorage(reactContext)
  private val nearby = FerryNearby(reactContext)
  private val links = ConcurrentHashMap<String, FerryLink>()
  private var pickPromise: Promise? = null
  private var pickRequest = 0
  private var pickMax = 4
  private var scanPromise: Promise? = null
  private var authBusy = false
  private var activePrompt: BiometricPrompt? = null

  init {
    reactContext.addActivityEventListener(this)
  }

  private fun reject(promise: Promise, error: Throwable) {
    promise.reject("paneferry", error.message ?: "操作失败", error)
  }

  private fun link(handle: String): FerryLink =
    links[handle] ?: throw IllegalStateException("连接已关闭")

  override fun open(address: String, pin: String, slot: String, promise: Promise) {
    net.execute {
      try {
        UUID.fromString(slot)
        val link = FerryLink(reactContext, address, pin.takeIf { it.isNotEmpty() }, slot)
        if (pin.isNotEmpty()) link.post("identity", JSONObject())
        val handle = UUID.randomUUID().toString()
        links[handle] = link
        promise.resolve(handle)
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun close(handle: String) {
    links.remove(handle)
  }

  override fun pair(handle: String, token: String, promise: Promise) {
    net.execute {
      try {
        promise.resolve(link(handle).pair(token).toString())
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun pairStatus(handle: String, transaction: String, promise: Promise) {
    net.execute {
      try {
        val result = link(handle).post("pair/status", JSONObject().put("handle", transaction))
        promise.resolve(result.toString())
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun rpc(handle: String, request: String, promise: Promise) {
    net.execute {
      try {
        val args = JSONObject(request)
        promise.resolve(link(handle).post("rpc", args).toString())
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun removeIdentity(slot: String) {
    io.execute {
      try {
        FerryIdentity.remove(reactContext, slot)
      } catch (_: Exception) {
      }
    }
  }

  override fun nearby(enabled: Boolean, promise: Promise) {
    reactContext.runOnUiQueueThread {
      try {
        if (enabled) nearby.start() else nearby.stop()
        promise.resolve(nearby.json())
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun scan(cancelTitle: String, promise: Promise) {
    reactContext.runOnUiQueueThread {
      val activity = reactContext.currentActivity
      if (activity == null) {
        promise.reject("paneferry", "相机界面不可用")
        return@runOnUiQueueThread
      }
      if (scanPromise != null) {
        promise.reject("paneferry", "正在扫码")
        return@runOnUiQueueThread
      }
      scanPromise = promise
      try {
        val options =
          ScanOptions()
            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setPrompt(cancelTitle)
            .setBeepEnabled(false)
            .setOrientationLocked(false)
        val intent: Intent = ScanContract().createIntent(activity, options)
        activity.startActivityForResult(intent, REQUEST_SCAN)
      } catch (error: Throwable) {
        scanPromise = null
        reject(promise, error)
      }
    }
  }

  override fun pickImages(maxCount: Double, promise: Promise) {
    reactContext.runOnUiQueueThread {
      val activity = reactContext.currentActivity
      if (activity == null) {
        promise.reject("paneferry", "无法打开选择器")
        return@runOnUiQueueThread
      }
      if (pickPromise != null) {
        promise.reject("paneferry", "正在选择附件")
        return@runOnUiQueueThread
      }
      pickPromise = promise
      pickRequest = REQUEST_IMAGES
      pickMax = maxCount.toInt().coerceIn(1, 4)
      try {
        val intent =
          Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, pickMax > 1)
          }
        activity.startActivityForResult(intent, REQUEST_IMAGES)
      } catch (error: Throwable) {
        pickPromise = null
        reject(promise, error)
      }
    }
  }

  override fun pickFiles(maxCount: Double, promise: Promise) {
    reactContext.runOnUiQueueThread {
      val activity = reactContext.currentActivity
      if (activity == null) {
        promise.reject("paneferry", "无法打开选择器")
        return@runOnUiQueueThread
      }
      if (pickPromise != null) {
        promise.reject("paneferry", "正在选择附件")
        return@runOnUiQueueThread
      }
      pickPromise = promise
      pickRequest = REQUEST_FILES
      pickMax = maxCount.toInt().coerceIn(1, 4)
      try {
        val intent =
          Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, pickMax > 1)
          }
        activity.startActivityForResult(intent, REQUEST_FILES)
      } catch (error: Throwable) {
        pickPromise = null
        reject(promise, error)
      }
    }
  }

  override fun systemState(promise: Promise) {
    promise.resolve(FerryInbox.take().toString())
  }

  override fun enablePush(promise: Promise) {
    // FCM alone is not usable in mainland China. Keep this disabled until a
    // provider-agnostic router (FCM + OEM channels or an aggregator) is chosen.
    promise.resolve(false)
  }

  override fun dismissLaunchCover() {}

  override fun transition(ticket: String, phase: String, reduced: Boolean) {}

  override fun haptic(style: String) {
    reactContext.runOnUiQueueThread {
      try {
        val vibrator =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (reactContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager)
              .defaultVibrator
          } else {
            @Suppress("DEPRECATION")
            reactContext.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
          }
        val millis =
          when (style) {
            "selection" -> 12L
            "medium" -> 32L
            "success" -> 42L
            "warning" -> 52L
            "error" -> 62L
            else -> 18L
          }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          vibrator.vibrate(VibrationEffect.createOneShot(millis, 180))
        } else {
          @Suppress("DEPRECATION")
          vibrator.vibrate(millis)
        }
      } catch (_: Exception) {
      }
    }
  }

  override fun load(promise: Promise) {
    io.execute {
      try {
        promise.resolve(storage.load())
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun store(key: String, value: String?, durable: Boolean, promise: Promise) {
    io.execute {
      try {
        storage.store(key, value, durable)
        promise.resolve(true)
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun flush(promise: Promise) {
    io.execute {
      try {
        storage.flush()
        promise.resolve(true)
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun markdown(text: String, promise: Promise) {
    io.execute {
      try {
        promise.resolve(FerryMarkdown.parse(text))
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun cacheMedia(id: String, mime: String, base64: String, promise: Promise) {
    io.execute {
      try {
        val safeId = id.replace(Regex("[^A-Za-z0-9_.-]"), "_")
        if (safeId.isEmpty()) throw IllegalArgumentException("图片编码无效")
        val data = Base64.decode(base64, Base64.DEFAULT)
        if (data.isEmpty()) throw IllegalArgumentException("图片编码无效")
        val extension =
          when (mime.lowercase()) {
            "image/jpeg", "image/jpg" -> "jpg"
            "image/webp" -> "webp"
            "image/gif" -> "gif"
            else -> "png"
          }
        val directory = File(reactContext.cacheDir, "pokerex-media").apply { mkdirs() }
        val file = File(directory, safeId + "." + extension)
        file.writeBytes(data)
        trimMedia(directory, file)
        promise.resolve(Uri.fromFile(file).toString())
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun shareMedia(filePath: String, promise: Promise) {
    reactContext.runOnUiQueueThread {
      try {
        val file = mediaFile(filePath)
        val uri =
          FileProvider.getUriForFile(reactContext, reactContext.packageName + ".files", file)
        val intent =
          Intent(Intent.ACTION_SEND).apply {
            type = mimeOf(file)
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
        val activity = reactContext.currentActivity ?: throw IllegalStateException("当前界面暂不支持分享")
        activity.startActivity(Intent.createChooser(intent, null))
        promise.resolve(true)
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun saveToPhotos(filePath: String, promise: Promise) {
    io.execute {
      try {
        val file = mediaFile(filePath)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
          throw IllegalStateException("Android 10 及以上支持保存到相册")
        }
        val values =
          ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, file.name)
            put(MediaStore.Images.Media.MIME_TYPE, mimeOf(file))
            put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Pokerex")
            put(MediaStore.Images.Media.IS_PENDING, 1)
          }
        val resolver = reactContext.contentResolver
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
          ?: throw IllegalStateException("保存图片失败")
        resolver.openOutputStream(uri)?.use { output -> file.inputStream().use { it.copyTo(output) } }
          ?: throw IllegalStateException("保存图片失败")
        values.clear()
        values.put(MediaStore.Images.Media.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        promise.resolve(true)
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun biometry(promise: Promise) {
    reactContext.runOnUiQueueThread {
      try {
        val manager = BiometricManager.from(reactContext)
        if (
          manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK) ==
            BiometricManager.BIOMETRIC_SUCCESS
        ) {
          val packageManager = reactContext.packageManager
          val result =
            when {
              packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_FACE) -> "faceID"
              packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_FINGERPRINT) -> "touchID"
              else -> "passcode"
            }
          promise.resolve(result)
        } else if (
          manager.canAuthenticate(BiometricManager.Authenticators.DEVICE_CREDENTIAL) ==
            BiometricManager.BIOMETRIC_SUCCESS
        ) {
          promise.resolve("passcode")
        } else {
          promise.resolve("none")
        }
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun authenticate(reason: String, promise: Promise) {
    reactContext.runOnUiQueueThread {
      val activity = reactContext.currentActivity as? FragmentActivity
      if (activity == null) {
        promise.reject("paneferry", "unavailable")
        return@runOnUiQueueThread
      }
      if (authBusy) {
        promise.reject("paneferry", "failed")
        return@runOnUiQueueThread
      }
      authBusy = true
      try {
        val executor = ContextCompat.getMainExecutor(reactContext)
        val prompt =
          BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
              override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                authBusy = false
                activePrompt = null
                promise.resolve(
                  when (errorCode) {
                    BiometricPrompt.ERROR_USER_CANCELED,
                    BiometricPrompt.ERROR_NEGATIVE_BUTTON,
                    BiometricPrompt.ERROR_CANCELED -> "cancel"
                    BiometricPrompt.ERROR_LOCKOUT,
                    BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> "lockout"
                    BiometricPrompt.ERROR_NO_BIOMETRICS,
                    BiometricPrompt.ERROR_HW_NOT_PRESENT,
                    BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL -> "unavailable"
                    else -> "failed"
                  }
                )
              }

              override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                authBusy = false
                activePrompt?.cancelAuthentication()
                activePrompt = null
                promise.resolve("success")
              }
            },
          )
        val info =
          BiometricPrompt.PromptInfo.Builder()
            .setTitle("Pokerex")
            .setSubtitle(reason)
            .setAllowedAuthenticators(
              BiometricManager.Authenticators.BIOMETRIC_WEAK or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
            .build()
        activePrompt = prompt
        prompt.authenticate(info)
      } catch (error: Throwable) {
        authBusy = false
        promise.reject("paneferry", "failed")
      }
    }
  }

  override fun copy(text: String) {
    reactContext.runOnUiQueueThread {
      try {
        val manager = reactContext.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        manager.setPrimaryClip(ClipData.newPlainText("Pokerex", text))
      } catch (_: Exception) {
      }
    }
  }

  override fun uuid(): String = UUID.randomUUID().toString()

  override fun onActivityResult(
    activity: Activity,
    requestCode: Int,
    resultCode: Int,
    data: Intent?,
  ) {
    if (requestCode == REQUEST_SCAN) {
      val promise = scanPromise ?: return
      scanPromise = null
      val result = ScanIntentResult.parseActivityResult(resultCode, data)
      if (result.contents == null) promise.reject("paneferry", "已取消扫码")
      else promise.resolve(result.contents)
      return
    }
    if (requestCode != REQUEST_IMAGES && requestCode != REQUEST_FILES) return
    val promise = pickPromise ?: return
    val kind = pickRequest
    pickPromise = null
    if (resultCode != Activity.RESULT_OK || data == null) {
      promise.resolve("[]")
      return
    }
    val uris = ArrayList<Uri>()
    data.clipData?.let { clip ->
      for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri)
    }
    data.data?.let { if (uris.isEmpty()) uris.add(it) }
    if (uris.isEmpty()) {
      promise.resolve("[]")
      return
    }
    io.execute {
      try {
        val limited = uris.take(pickMax)
        val result =
          if (kind == REQUEST_IMAGES) readImages(limited) else readFiles(limited)
        promise.resolve(result)
      } catch (error: Throwable) {
        reject(promise, error)
      }
    }
  }

  override fun onNewIntent(intent: Intent) {
    FerryInbox.consume(intent)
  }

  private fun readImages(uris: List<Uri>): String {
    val array = JSONArray()
    for ((index, uri) in uris.withIndex()) {
      val bitmap = decodeBitmap(uri)
      val name = displayName(uri) ?: ("image-" + (index + 1) + ".jpg")
      val length = maxOf(bitmap.width, bitmap.height)
      val edge = minOf(length, 1600)
      val scaled =
        if (length > edge) {
          val ratio = edge.toFloat() / length
          Bitmap.createScaledBitmap(
            bitmap,
            maxOf(1, (bitmap.width * ratio).toInt()),
            maxOf(1, (bitmap.height * ratio).toInt()),
            true,
          )
        } else {
          bitmap
        }
      var quality = 82
      var bytes = compress(scaled, quality)
      while (bytes.size > 1_200_000 && quality > 55) {
        quality -= 13
        bytes = compress(scaled, quality)
      }
      if (bytes.size > 1_200_000) throw IllegalStateException("无法将图片压缩至大小限制内")
      val objectValue =
        JSONObject()
          .put("name", name)
          .put("mime", "image/jpeg")
          .put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
          .put("width", scaled.width)
          .put("height", scaled.height)
          .put("size", bytes.size)
      array.put(objectValue)
      if (scaled !== bitmap) scaled.recycle()
      bitmap.recycle()
    }
    return array.toString()
  }

  private fun decodeBitmap(uri: Uri): Bitmap {
    val resolver = reactContext.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IllegalStateException("无法读取或解码图片")
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1600) sample *= 2
    val options = BitmapFactory.Options().apply { inSampleSize = sample }
    val bitmap =
      resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        ?: throw IllegalStateException("无法读取或解码图片")
    val orientation =
      try {
        resolver.openInputStream(uri)?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) } ?: 1
      } catch (_: Exception) {
        1
      }
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
    }
    return if (matrix.isIdentity) {
      bitmap
    } else {
      val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
      if (rotated !== bitmap) bitmap.recycle()
      rotated
    }
  }

  private fun compress(bitmap: Bitmap, quality: Int): ByteArray {
    val output = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output)
    return output.toByteArray()
  }

  private fun readFiles(uris: List<Uri>): String {
    val array = JSONArray()
    for (uri in uris) {
      val bytes = readLimited(uri)
      array.put(
        JSONObject()
          .put("name", displayName(uri) ?: "attachment")
          .put("mime", "application/octet-stream")
          .put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
          .put("size", bytes.size)
      )
    }
    return array.toString()
  }

  private fun readLimited(uri: Uri): ByteArray {
    val input =
      reactContext.contentResolver.openInputStream(uri)
        ?: throw IllegalStateException("无法读取所选文件")
    input.use {
      val output = ByteArrayOutputStream()
      val buffer = ByteArray(8192)
      var total = 0
      while (true) {
        val read = it.read(buffer)
        if (read < 0) break
        total += read
        if (total > MAX_FILE) throw IllegalStateException("单个文件最多 4 MB")
        output.write(buffer, 0, read)
      }
      return output.toByteArray()
    }
  }

  private fun displayName(uri: Uri): String? {
    return try {
      reactContext.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { cursor ->
          if (cursor.moveToFirst()) cursor.getString(0) else null
        }
    } catch (_: Exception) {
      null
    }
  }

  private fun mediaFile(filePath: String): File {
    val directory = File(reactContext.cacheDir, "pokerex-media").canonicalFile
    val raw = if (filePath.startsWith("file://")) Uri.parse(filePath) else Uri.fromFile(File(filePath))
    val file = File(raw.path ?: throw IllegalArgumentException("图片文件暂不可用")).canonicalFile
    if (!file.path.startsWith(directory.path + File.separator) || !file.exists()) {
      throw IllegalArgumentException("图片文件暂不可用")
    }
    return file
  }

  private fun mimeOf(file: File): String =
    when (file.extension.lowercase()) {
      "jpg", "jpeg" -> "image/jpeg"
      "png" -> "image/png"
      "webp" -> "image/webp"
      "gif" -> "image/gif"
      else -> "application/octet-stream"
    }

  private fun trimMedia(directory: File, keep: File) {
    val files = directory.listFiles()?.toList() ?: return
    var total = files.sumOf { it.length() }
    if (total <= 64L * 1024 * 1024) return
    files.sortedBy { it.lastModified() }.forEach { file ->
      if (total > 48L * 1024 * 1024 && file != keep) {
        total -= file.length()
        file.delete()
      }
    }
  }

  override fun invalidate() {
    links.clear()
    nearby.stop()
    io.shutdown()
    net.shutdown()
    super.invalidate()
  }

  companion object {
    private const val REQUEST_IMAGES = 0x5101
    private const val REQUEST_FILES = 0x5102
    private const val REQUEST_SCAN = 0x5103
    private const val MAX_FILE = 4 * 1024 * 1024
  }
}
