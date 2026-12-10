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

/** A compact terminal canvas: exact cell grid, scroll/zoom-friendly, tap to focus the IME. */
class FerryGridView(context: Context) : View(context) {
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

        override fun onSingleTapUp(e: MotionEvent): Boolean {
          emitInputTap()
          return true
        }
      },
    )

  private var columns = 80
  private var rows = 24
  private var lines: List<List<Span>> = emptyList()
  private var cursorX = 0
  private var cursorY = 0
  private var cursorVisible = false
  private var owner = ""
  private var fontScale = 1.0
  private var initialX = 0.0
  private var initialY = 0.0
  private var positioned = false
  private var offsetX = 0f
  private var offsetY = 0f
  private var lastColumns = 0
  private var lastRows = 0
  private var lastPositionAt = 0L

  private val keyboard =
    context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager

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

  override fun onCheckIsTextEditor(): Boolean = true

  override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection {
    outAttrs.inputType =
      InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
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

  override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: android.graphics.Rect?) {
    super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
    if (!gainFocus) {
      emit("topInputBlur", Arguments.createMap().apply { putString("owner", owner) })
    }
  }

  fun setSnapshot(value: String?) {
    if (value.isNullOrEmpty()) return
    try {
      val frame = JSONObject(value)
      columns = max(1, frame.optInt("columns", columns))
      rows = max(1, frame.optInt("rows", rows))
      cursorX = frame.optInt("cursorX", 0)
      cursorY = frame.optInt("cursorY", 0)
      cursorVisible = frame.optBoolean("cursorVisible", false)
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
      lines = parsed
      if (!positioned) {
        offsetX = initialX.toFloat()
        offsetY = initialY.toFloat()
        positioned = true
      }
      clamp()
      invalidate()
      emitViewport()
    } catch (_: Exception) {
      lines = emptyList()
      invalidate()
    }
  }

  fun setOwner(value: String?) {
    owner = value ?: ""
  }

  fun setFontScale(value: Double) {
    fontScale = value.coerceIn(0.5, 2.5)
    clamp()
    invalidate()
    emitViewport()
  }

  fun setInitialX(value: Double) {
    if (value.isFinite()) initialX = value
    if (!positioned) offsetX = initialX.toFloat()
  }

  fun setInitialY(value: Double) {
    if (value.isFinite()) initialY = value
    if (!positioned) offsetY = initialY.toFloat()
  }

  private var inputLabel = ""
  private var screenLabel = ""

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

  private fun textSize(): Float = 12f * resources.displayMetrics.density * fontScale.toFloat()

  private fun charWidth(): Float {
    paint.textSize = textSize()
    boldPaint.textSize = textSize()
    return max(1f, paint.measureText("M"))
  }

  private fun lineHeight(): Float {
    paint.textSize = textSize()
    val metrics = paint.fontMetrics
    return max(1f, metrics.descent - metrics.ascent + metrics.leading)
  }

  private fun clamp() {
    val contentWidth = columns * charWidth()
    val contentHeight = max(lines.size, rows) * lineHeight()
    offsetX = offsetX.coerceIn(0f, max(0f, contentWidth - width))
    offsetY = offsetY.coerceIn(0f, max(0f, contentHeight - height))
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    clamp()
    post { emitViewport() }
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (lines.isEmpty()) return
    paint.textSize = textSize()
    boldPaint.textSize = textSize()
    val cell = charWidth()
    val height = lineHeight()
    canvas.save()
    canvas.translate(-offsetX, -offsetY)
    var baseline = -paint.fontMetrics.ascent
    for (line in lines) {
      for (span in line) {
        val left = span.x * cell
        val top = baseline + paint.fontMetrics.ascent
        val bg = if (span.inverse) span.fg else span.bg
        val fg = if (span.inverse) span.bg else span.fg
        if (!bg.isNullOrEmpty() && bg != "default") {
          paint.color = parse(bg, Color.TRANSPARENT)
          canvas.drawRect(left, top, left + span.width * cell, top + height, paint)
        }
        paint.color = parse(fg, Color.rgb(242, 242, 247))
        boldPaint.color = paint.color
        canvas.drawText(span.text, left, baseline, if (span.bold) boldPaint else paint)
      }
      baseline += height
    }
    if (cursorVisible) {
      paint.color = Color.rgb(242, 242, 247)
      val left = cursorX * cell
      val top = cursorY * height
      canvas.drawRect(left, top, left + cell, top + height, paint)
    }
    canvas.restore()
  }

  private fun parse(value: String, fallback: Int): Int =
    try {
      if (value.startsWith("#")) Color.parseColor(value) else fallback
    } catch (_: Exception) {
      fallback
    }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_UP) {
      emitPosition(true)
    }
    return gesture.onTouchEvent(event) || super.onTouchEvent(event)
  }

  private fun emitPosition(force: Boolean) {
    val now = System.currentTimeMillis()
    if (!force && now - lastPositionAt < 200) return
    lastPositionAt = now
    emit("topPosition", Arguments.createMap().apply {
      putString("owner", owner)
      putDouble("x", offsetX.toDouble())
      putDouble("y", offsetY.toDouble())
    })
  }

  private fun emitViewport() {
    if (width == 0 || height == 0) return
    val nextColumns = max(1, (width / charWidth()).toInt())
    val nextRows = max(1, (height / lineHeight()).toInt())
    if (nextColumns == lastColumns && nextRows == lastRows) return
    lastColumns = nextColumns
    lastRows = nextRows
    emit("topViewport", Arguments.createMap().apply {
      putString("owner", owner)
      putInt("columns", nextColumns)
      putInt("rows", nextRows)
    })
  }

  private fun emitInputTap() {
    emit("topInputTap", Arguments.createMap().apply { putString("owner", owner) })
  }

  private fun emitCommit(text: String) {
    emit("topCommit", Arguments.createMap().apply { putString("text", text) })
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
