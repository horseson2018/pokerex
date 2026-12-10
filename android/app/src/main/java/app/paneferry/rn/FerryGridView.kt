package app.paneferry.rn

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.InputType
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min

/** A terminal canvas with the same exact 2D, fit, original and reflow modes as the iOS view. */
class FerryGridView(context: Context) : View(context) {
  private data class ImageBox(
    val mediaId: String,
    val name: String,
    val row: Int,
    val col: Int,
    val cols: Int,
    val rows: Int,
  )

  private data class Span(
    val x: Int,
    val width: Int,
    val text: String,
    val fg: String,
    val bg: String,
    val bold: Boolean,
    val inverse: Boolean,
  )

  private val paint =
    Paint(Paint.ANTI_ALIAS_FLAG).apply {
      typeface = Typeface.MONOSPACE
      color = Color.WHITE
    }
  private val boldPaint =
    Paint(Paint.ANTI_ALIAS_FLAG).apply {
      typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
      color = Color.WHITE
    }
  private val gesture =
    GestureDetector(
      context,
      object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent): Boolean = true

        override fun onScroll(
          e1: MotionEvent?,
          e2: MotionEvent,
          distanceX: Float,
          distanceY: Float,
        ): Boolean {
          offsetX += distanceX
          offsetY += distanceY
          clamp()
          invalidate()
          emitPosition(false)
          return true
        }

        override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
          val point = contentPoint(e.x, e.y)
          val hit = imageAt(point.first, point.second)
          if (hit != null) emitImageTap(hit.mediaId) else emitInputTap()
          return true
        }

        override fun onDoubleTap(e: MotionEvent): Boolean {
          zoom = if (zoom > 1.05f) 1f else 2f
          zoomFocusX = e.x
          zoomFocusY = e.y
          invalidate()
          return true
        }
      },
    )
  private val scaleDetector =
    ScaleGestureDetector(
      context,
      object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(detector: ScaleGestureDetector): Boolean {
          zoom = (zoom * detector.scaleFactor).coerceIn(1f, 3f)
          zoomFocusX = detector.focusX
          zoomFocusY = detector.focusY
          invalidate()
          return true
        }
      },
    )
  private val keyboard =
    context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager

  private var columns = 80
  private var rows = 24
  private var altScreen = false
  private var sourceLines: List<List<Span>> = emptyList()
  private var lines: List<List<Span>> = emptyList()
  private var visualColumns = 80
  private var cursorX = 0
  private var cursorY = 0
  private var cursorVisible = false
  private var images: List<ImageBox> = emptyList()
  private var owner = ""
  private var widthMode = "auto"
  private var fontScale = 1.0
  private var initialX = 0.0
  private var initialY = 0.0
  private var positioned = false
  private var offsetX = 0f
  private var offsetY = 0f
  private var cell = 8f
  private var rowHeight = 16f
  private var fontSize = 12f
  private var horizontalScale = 1f
  private var zoom = 1f
  private var zoomFocusX = 0f
  private var zoomFocusY = 0f
  private var lastColumns = 0
  private var lastRows = 0
  private var lastPositionAt = 0L
  private var inputLabel = ""
  private var screenLabel = ""

  init {
    setBackgroundColor(Color.parseColor("#0A0B0A"))
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    isFocusable = true
    isFocusableInTouchMode = true
  }

  fun setKeyboardActive(value: Boolean) {
    if (value) {
      requestFocus()
      post { keyboard.showSoftInput(this, InputMethodManager.SHOW_IMPLICIT) }
    } else {
      keyboard.hideSoftInputFromWindow(windowToken, 0)
      clearFocus()
    }
  }

  fun setSnapshot(value: String?) {
    if (value.isNullOrEmpty()) return
    try {
      val frame = JSONObject(value)
      columns = max(1, frame.optInt("columns", columns))
      rows = max(1, frame.optInt("rows", rows))
      altScreen = frame.optBoolean("altScreen", false)
      cursorX = frame.optInt("cursorX", 0)
      cursorY = frame.optInt("cursorY", 0)
      cursorVisible = frame.optBoolean("cursorVisible", false)
      images = parseImages(frame.optJSONArray("images"))
      val parsed = ArrayList<List<Span>>()
      val source = frame.optJSONArray("lines") ?: JSONArray()
      for (row in 0 until source.length()) {
        val rowArray = source.optJSONArray(row) ?: JSONArray()
        val spans = ArrayList<Span>()
        for (index in 0 until rowArray.length()) {
          val span = rowArray.optJSONObject(index) ?: continue
          spans.add(
            Span(
              span.optInt("x", 0),
              max(1, span.optInt("width", 1)),
              span.optString("text", ""),
              span.optString("fg", ""),
              span.optString("bg", ""),
              span.optBoolean("bold", false),
              span.optBoolean("inverse", false),
            )
          )
        }
        parsed.add(spans)
      }
      sourceLines = parsed
      if (!positioned) {
        offsetX = initialX.toFloat()
        offsetY = initialY.toFloat()
        positioned = true
      }
      updateLayout()
    } catch (_: Exception) {
      sourceLines = emptyList()
      lines = emptyList()
      invalidate()
    }
  }

  private fun parseImages(source: JSONArray?): List<ImageBox> {
    if (source == null) return emptyList()
    val result = ArrayList<ImageBox>()
    for (index in 0 until source.length()) {
      val image = source.optJSONObject(index) ?: continue
      result.add(
        ImageBox(
          image.optString("mediaId", ""),
          image.optString("name", ""),
          image.optInt("row", 0),
          image.optInt("col", 0),
          max(1, image.optInt("cols", 1)),
          max(1, image.optInt("rows", 1)),
        )
      )
    }
    return result
  }

  private fun imageAt(x: Float, y: Float): ImageBox? {
    for (image in images.reversed()) {
      val left = image.col * cell
      val top = image.row * rowHeight
      if (x >= left && x <= left + image.cols * cell && y >= top && y <= top + image.rows * rowHeight) {
        return image
      }
    }
    return null
  }

  fun setOwner(value: String?) {
    val next = value ?: ""
    if (next != owner) {
      owner = next
      zoom = 1f
    }
  }

  fun setFontScale(value: Double) {
    fontScale = value.coerceIn(0.5, 2.5)
    updateLayout()
  }

  fun setWidthMode(value: String?) {
    widthMode = value ?: "auto"
    updateLayout()
  }

  fun setInitialX(value: Double) {
    if (value.isFinite()) initialX = value
    if (!positioned) offsetX = initialX.toFloat()
  }

  fun setInitialY(value: Double) {
    if (value.isFinite()) initialY = value
    if (!positioned) offsetY = initialY.toFloat()
  }

  fun setInputLabel(value: String?) {
    inputLabel = value ?: ""
    updateAccessibility()
  }

  fun setScreenLabel(value: String?) {
    screenLabel = value ?: ""
    updateAccessibility()
  }

  private fun updateAccessibility() {
    contentDescription = screenLabel.ifEmpty { inputLabel }
    tooltipText = inputLabel.ifEmpty { screenLabel }
  }

  private fun baseTextSize(): Float = 11.25f * resources.displayMetrics.density * fontScale.toFloat()

  private fun baseCell(): Float {
    paint.textSize = baseTextSize()
    return max(1f, paint.measureText("M"))
  }

  private fun resolvedMode(): String =
    when (widthMode) {
      "fit", "original", "reflow" -> widthMode
      // 2D is the safe default for live frames; reflow remains an explicit choice.
      else -> "fit"
    }

  private fun hasBox(): Boolean {
    for (row in sourceLines) {
      for (span in row) {
        for (ch in span.text) {
          if (ch == '\u2502' || ch == '\u2503' || ch == '\u2551') return true
        }
      }
    }
    return false
  }

  private fun updateLayout() {
    if (width <= 0 || rows <= 1) {
      lines = sourceLines
      invalidate()
      return
    }
    val base = baseTextSize()
    val baseCell = baseCell()
    val mode = resolvedMode()
    when (mode) {
      "original" -> {
        fontSize = base
        horizontalScale = 1f
        cell = baseCell
        visualColumns = columns
        lines = sourceLines
      }
      "fit" -> {
        cell = width.toFloat() / max(1, columns)
        fontSize = base
        horizontalScale = cell / baseCell
        visualColumns = columns
        lines = sourceLines
      }
      else -> {
        val target = max(2, min(512, (width / baseCell).toInt()))
        cell = width.toFloat() / target
        fontSize = base
        horizontalScale = cell / baseCell
        visualColumns = target
        lines = reflow(sourceLines, target)
      }
    }
    paint.textSize = fontSize
    val metrics = paint.fontMetrics
    rowHeight = max(1f, metrics.descent - metrics.ascent + metrics.leading)
    clamp()
    invalidate()
    emitViewport()
  }

  private data class Cell(
    val text: String,
    val width: Int,
    val fg: String,
    val bg: String,
    val bold: Boolean,
    val inverse: Boolean,
  )

  private fun reflow(source: List<List<Span>>, target: Int): List<List<Span>> {
    val result = ArrayList<ArrayList<Span>>()
    var line = ArrayList<Span>()
    var column = 0
    fun flush() {
      result.add(line)
      line = ArrayList()
      column = 0
    }
    for (row in source) {
      val cells = ArrayList<Cell>()
      var at = 0
      for (span in row) {
        while (at < span.x) {
          cells.add(Cell(" ", 1, span.fg, span.bg, false, false))
          at++
        }
        for (ch in span.text) {
          val width = if (isWide(ch)) 2 else 1
          cells.add(Cell(ch.toString(), width, span.fg, span.bg, span.bold, span.inverse))
          at += width
        }
        while (at < span.x + span.width) {
          cells.add(Cell(" ", 1, span.fg, span.bg, false, false))
          at++
        }
      }
      for (cell in cells) {
        if (column + cell.width > target) flush()
        line.add(
          Span(
            x = column,
            width = cell.width,
            text = cell.text,
            fg = cell.fg,
            bg = cell.bg,
            bold = cell.bold,
            inverse = cell.inverse,
          )
        )
        column += cell.width
      }
      flush()
    }
    if (line.isNotEmpty()) result.add(line)
    return result
  }

  private fun isWide(ch: Char): Boolean {
    val c = ch.code
    return c >= 0x1100 &&
      (c <= 0x115f ||
        c in 0x2e80..0xa4cf ||
        c in 0xac00..0xd7a3 ||
        c in 0xf900..0xfaff ||
        c in 0xfe30..0xfe4f ||
        c in 0xff00..0xff60 ||
        c in 0xffe0..0xffe6 ||
        c >= 0xd800)
  }

  private fun clamp() {
    val contentWidth = visualColumns * cell
    val contentHeight = lines.size * rowHeight
    offsetX = offsetX.coerceIn(0f, max(0f, contentWidth - width))
    offsetY = offsetY.coerceIn(0f, max(0f, contentHeight - height))
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    updateLayout()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (lines.isEmpty()) return
    paint.textSize = fontSize
    boldPaint.textSize = fontSize
    canvas.save()
    if (zoom != 1f) {
      canvas.translate(zoomFocusX, zoomFocusY)
      canvas.scale(zoom, zoom)
      canvas.translate(-zoomFocusX - offsetX, -zoomFocusY - offsetY)
    } else {
      canvas.translate(-offsetX, -offsetY)
    }
    var baseline = -paint.fontMetrics.ascent
    for (line in lines) {
      for (span in line) {
        val left = span.x * cell
        val top = baseline + paint.fontMetrics.ascent
        val bg = if (span.inverse) span.fg else span.bg
        val fg = if (span.inverse) span.bg else span.fg
        if (!bg.isNullOrEmpty() && bg != "default") {
          paint.color = parse(bg, Color.TRANSPARENT)
          canvas.drawRect(left, top, left + span.width * cell, top + rowHeight, paint)
        }
        paint.color = parse(fg, Color.rgb(242, 242, 247))
        boldPaint.color = paint.color
        canvas.save()
        canvas.scale(horizontalScale, 1f, left, baseline)
        canvas.drawText(span.text, left, baseline, if (span.bold) boldPaint else paint)
        canvas.restore()
      }
      baseline += rowHeight
    }
    for (image in images) {
      val left = image.col * cell + 2f
      val top = image.row * rowHeight + 2f
      val right = (image.col + image.cols) * cell - 2f
      val bottom = (image.row + image.rows) * rowHeight - 2f
      if (right - left < 8f || bottom - top < 8f) continue
      paint.color = Color.rgb(24, 26, 26)
      canvas.drawRoundRect(left, top, right, bottom, 6f, 6f, paint)
      paint.color = Color.rgb(142, 142, 147)
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 1f * resources.displayMetrics.density
      canvas.drawRoundRect(left, top, right, bottom, 6f, 6f, paint)
      paint.style = Paint.Style.FILL
      paint.color = Color.rgb(142, 142, 147)
      paint.textSize = min(12f * resources.displayMetrics.density, (bottom - top) / 2)
      canvas.drawText("▧", left + 6f, (top + bottom) / 2 + paint.textSize / 3, paint)
    }
    paint.textSize = fontSize
    if (cursorVisible) {
      paint.color = Color.rgb(242, 242, 247)
      val left = cursorX * cell
      val top = cursorY * rowHeight
      canvas.drawRect(left, top, left + cell, top + rowHeight, paint)
    }
    canvas.restore()
  }

  private fun parse(value: String, fallback: Int): Int =
    try {
      if (value.startsWith("#")) Color.parseColor(value) else fallback
    } catch (_: Exception) {
      fallback
    }

  private fun contentPoint(x: Float, y: Float): Pair<Float, Float> {
    if (zoom == 1f) return (x + offsetX) to (y + offsetY)
    return ((x - zoomFocusX) / zoom + zoomFocusX + offsetX) to
      ((y - zoomFocusY) / zoom + zoomFocusY + offsetY)
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_UP) emitPosition(true)
    scaleDetector.onTouchEvent(event)
    return gesture.onTouchEvent(event) || super.onTouchEvent(event)
  }

  private fun emitPosition(force: Boolean) {
    val now = System.currentTimeMillis()
    if (!force && now - lastPositionAt < 200) return
    lastPositionAt = now
    emit(
      "topPosition",
      Arguments.createMap().apply {
        putString("owner", owner)
        putDouble("x", offsetX.toDouble())
        putDouble("y", offsetY.toDouble())
      },
    )
  }

  private fun emitViewport() {
    if (width == 0 || height == 0) return
    val baseCell = baseCell()
    val nextColumns = max(2, min(512, (width / baseCell).toInt()))
    val nextRows = max(1, min(256, (height / rowHeight).toInt()))
    if (nextColumns == lastColumns && nextRows == lastRows) return
    lastColumns = nextColumns
    lastRows = nextRows
    emit(
      "topViewport",
      Arguments.createMap().apply {
        putString("owner", owner)
        putInt("columns", nextColumns)
        putInt("rows", nextRows)
      },
    )
  }

  private fun emitImageTap(mediaId: String) {
    emit(
      "topImageTap",
      Arguments.createMap().apply {
        putString("owner", owner)
        putString("mediaId", mediaId)
      },
    )
  }

  private fun emitInputTap() {
    emit("topInputTap", Arguments.createMap().apply { putString("owner", owner) })
  }

  private fun emitCommit(text: String) {
    emit("topCommit", Arguments.createMap().apply { putString("text", text) })
  }

  override fun onCheckIsTextEditor(): Boolean = true

  override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection {
    outAttrs.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    outAttrs.imeOptions = EditorInfo.IME_ACTION_NONE or EditorInfo.IME_FLAG_NO_EXTRACT_UI
    return object : BaseInputConnection(this, false) {
      override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean {
        if (!text.isNullOrEmpty()) emitCommit(text.toString())
        return true
      }

      override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
        repeat(beforeLength) { emitCommit("\u007f") }
        return true
      }

      override fun sendKeyEvent(event: KeyEvent): Boolean {
        if (event.action != KeyEvent.ACTION_DOWN) return true
        when (event.keyCode) {
          KeyEvent.KEYCODE_DEL -> emitCommit("\u007f")
          KeyEvent.KEYCODE_ENTER -> emitCommit("\n")
          else -> {
            val char = event.unicodeChar
            if (char != 0) emitCommit(char.toChar().toString())
          }
        }
        return true
      }
    }
  }

  override fun onFocusChanged(
    gainFocus: Boolean,
    direction: Int,
    previouslyFocusedRect: android.graphics.Rect?,
  ) {
    super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
    if (!gainFocus) emit("topInputBlur", Arguments.createMap().apply { putString("owner", owner) })
  }

  private fun emit(name: String, payload: WritableMap) {
    val context = context as? ReactContext ?: return
    val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(context, id) ?: return
    dispatcher.dispatchEvent(FerryGridEvent(UIManagerHelper.getSurfaceId(this), id, name, payload))
  }
}

private class FerryGridEvent(
  surfaceId: Int,
  viewId: Int,
  private val name: String,
  private val payload: WritableMap,
) : Event<FerryGridEvent>(surfaceId, viewId) {
  override fun getEventName(): String = name
  override fun getEventData(): WritableMap = payload
  override fun canCoalesce(): Boolean = false
}
