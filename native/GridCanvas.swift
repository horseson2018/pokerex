import UIKit

struct Span: Decodable {
  var x: Int
  var width: Int
  var text: String
  var fg: String
  var bg: String
  var bold: Bool
  var inverse: Bool
}
struct GridImage: Decodable {
  var id: String
  var mediaId: String
  var name: String
  var filePath: String?
  var row: Int
  var col: Int
  var cols: Int
  var rows: Int
  var width: Int?
  var height: Int?
  var mode: String?
}
struct Grid: Decodable {
  var run: String?
  var thread: String?
  var columns: Int
  var rows: Int
  var cursorVisible: Bool?
  var altScreen: Bool?
  var cursorX: Int
  var cursorY: Int
  var lines: [[Span]]
  var images: [GridImage]?
  var stamp: String
}

private extension Grid {
  // Full-screen 2D TUIs (lazygit, yazi, vim, htop, etc.) paint an exact
  // columns x rows grid. Soft-wrapping them shreds box borders and pane splits.
  var prefers2DGrid: Bool {
    if let altScreen { return altScreen }
    // Fallback for hosts that do not send altScreen: detect vertical box
    // borders aligned at a shared non-zero column (multi-pane dividers or
    // right-hand box frames) across at least 4 rows.
    var verticalColumnCounts: [Int: Int] = [:]
    for row in lines {
      var seenInRow = Set<Int>()
      for span in row where span.x > 0 {
        for scalar in span.text.unicodeScalars {
          let v = scalar.value
          if v == 0x2502 || v == 0x2551 || v == 0x2503 {
            seenInRow.insert(span.x)
          }
        }
      }
      for col in seenInRow {
        let count = (verticalColumnCounts[col] ?? 0) + 1
        if count >= 4 { return true }
        verticalColumnCounts[col] = count
      }
    }
    return false
  }
}

// Ghostty groups ASCII cells with the same style. A Unicode grapheme normally
// has its own span, whose width is authoritative even for emoji sequences.
private struct ReflowLine {
  let columns: Int
  var cursor: Int?
  var visualLines: [[Span]] = [[]]
  private var wrapPadding = 0

  init(columns: Int, cursor: Int?) {
    self.columns = columns
    self.cursor = cursor
  }

  private mutating func place(_ source: Span, _ text: Substring, at index: Int, width: Int) {
    let y = index / columns
    while visualLines.count <= y { visualLines.append([]) }
    var part = source
    part.x = index % columns
    part.width = width
    part.text = String(text)
    visualLines[y].append(part)
  }

  mutating func append(_ span: Span) {
    guard span.x >= 0, span.width > 0 else { return }
    var index = span.x + wrapPadding
    let ascii = span.text.utf8.count == span.width && span.text.utf8.allSatisfy { $0 < 128 }
    if ascii || span.text.isEmpty {
      var text = span.text[...]
      var cells = span.width
      while cells > 0 {
        let take = min(cells, columns - index % columns)
        let part = text.prefix(take)
        place(span, part, at: index, width: take)
        text = text[part.endIndex...]
        index += take
        cells -= take
      }
      return
    }

    var charactersLeft = span.text.count
    var cellsLeft = span.width
    for character in span.text {
      let glyph = String(character)
      var width = 1
      if charactersLeft == 1 {
        width = cellsLeft
      } else if cellsLeft > charactersLeft {
        // Older or external frames may group mixed-width graphemes in a span.
        let wide = #"[\p{ea=W}\p{ea=F}\p{Emoji_Presentation}\uFE0F\u20E3]"#
        if cellsLeft - charactersLeft >= charactersLeft
          || glyph.range(of: wide, options: .regularExpression) != nil
        { width = 2 }
      }
      guard width > 0, width <= columns else { break }
      let room = columns - index % columns
      if width > room {
        // Insert a visual-only gap before a wide glyph at the right edge.
        if let cursor, cursor >= index { self.cursor = cursor + room }
        index += room
        wrapPadding += room
      }
      place(span, glyph[...], at: index, width: width)
      index += width
      cellsLeft -= width
      charactersLeft -= 1
    }
  }

  mutating func finish() {
    let minimumRows = (cursor ?? 0) / columns + 1
    while visualLines.count < minimumRows { visualLines.append([]) }
    // A snapshot pads short terminal lines to the desktop width. Keep any
    // painted cells and the cursor, without turning plain padding into pages.
    while visualLines.count > minimumRows, let last = visualLines.last,
      last.allSatisfy({ span in
        span.fg.isEmpty && span.bg.isEmpty && !span.bold && !span.inverse
          && span.text.utf8.allSatisfy { $0 == 32 }
      })
    { visualLines.removeLast() }
  }
}

private extension Grid {
  func reflowed(to maxCols: Int) -> Grid {
    var visual = self
    visual.columns = maxCols
    visual.lines = []
    visual.cursorVisible = false
    let sourceImages = images ?? []
    var rowStarts = Array(repeating: 0, count: max(0, rows))
    var rowEnds = Array(repeating: 0, count: max(0, rows))
    var mappedImages: [GridImage] = []
    for y in 0..<max(0, rows) {
      rowStarts[y] = visual.lines.count
      let hasCursor = cursorVisible != false && y == cursorY && cursorX >= 0 && cursorX < columns
      var line = ReflowLine(columns: maxCols, cursor: hasCursor ? cursorX : nil)
      if lines.indices.contains(y) {
        for span in lines[y] where span.x >= 0 && span.x < columns {
          line.append(span)
        }
      }
      line.finish()
      if let index = line.cursor {
        visual.cursorX = index % maxCols
        visual.cursorY = visual.lines.count + index / maxCols
        visual.cursorVisible = true
      }
      visual.lines.append(contentsOf: line.visualLines)
      rowEnds[y] = max(rowStarts[y], visual.lines.count - 1)
      // Insert reserved blank rows immediately beneath inline-anchored filename rows
      // so the image draws crisply without overlapping any terminal text.
      for var img in sourceImages where img.mode == "inline" && img.row == y {
        let imgCols = max(6, min(maxCols - 2, img.cols))
        let ratio = (img.width ?? 0) > 0 && (img.height ?? 0) > 0
          ? CGFloat(img.height!) / CGFloat(img.width!)
          : 0.75
        let imgRows = max(4, min(14, Int(round(CGFloat(imgCols) * 0.5 * ratio))))
        img.row = visual.lines.count
        img.col = min(1, max(0, maxCols - imgCols))
        img.cols = imgCols
        img.rows = imgRows
        img.mode = "overlay"
        mappedImages.append(img)
        visual.lines.append(contentsOf: Array(repeating: [], count: imgRows))
      }
    }
    for var img in sourceImages where img.mode != "inline" {
      guard rows > 0 else { continue }
      let srcStart = max(0, min(rows - 1, img.row))
      let srcEnd = max(srcStart, min(rows - 1, img.row + max(1, img.rows) - 1))
      img.row = rowStarts[srcStart]
      img.rows = max(2, rowEnds[srcEnd] - rowStarts[srcStart] + 1)
      img.col = max(0, min(maxCols - 4, img.col))
      img.cols = max(4, min(maxCols - img.col, img.cols))
      img.mode = "overlay"
      mappedImages.append(img)
    }
    visual.images = mappedImages.isEmpty ? nil : mappedImages
    visual.rows = visual.lines.count
    return visual
  }

  func withInlineImages() -> Grid {
    guard let sourceImages = images, sourceImages.contains(where: { $0.mode == "inline" }) else {
      return self
    }
    var visual = self
    visual.lines = []
    var rowStarts = Array(repeating: 0, count: max(0, rows))
    var rowEnds = Array(repeating: 0, count: max(0, rows))
    var mappedImages: [GridImage] = []
    for y in 0..<max(0, rows) {
      rowStarts[y] = visual.lines.count
      if y == cursorY { visual.cursorY = visual.lines.count }
      visual.lines.append(lines.indices.contains(y) ? lines[y] : [])
      rowEnds[y] = rowStarts[y]
      for var img in sourceImages where img.mode == "inline" && img.row == y {
        let imgCols = max(6, min(max(6, columns - 2), img.cols))
        let imgRows = max(4, min(14, img.rows))
        img.row = visual.lines.count
        img.col = max(0, min(max(0, columns - imgCols), img.col))
        img.cols = imgCols
        img.rows = imgRows
        img.mode = "overlay"
        mappedImages.append(img)
        visual.lines.append(contentsOf: Array(repeating: [], count: imgRows))
      }
    }
    for var img in sourceImages where img.mode != "inline" {
      guard rows > 0 else { continue }
      let srcStart = max(0, min(rows - 1, img.row))
      let srcEnd = max(srcStart, min(rows - 1, img.row + max(1, img.rows) - 1))
      img.row = rowStarts[srcStart]
      img.rows = max(2, rowEnds[srcEnd] - rowStarts[srcStart] + 1)
      mappedImages.append(img)
    }
    visual.images = mappedImages.isEmpty ? nil : mappedImages
    visual.rows = visual.lines.count
    return visual
  }
}

private func ttyColor(_ s: String, _ fg: Bool) -> UIColor {
  if let v = Int(s.dropFirst(), radix: 16), s.hasPrefix("#") {
    return UIColor(
      red: CGFloat(v >> 16) / 255, green: CGFloat((v >> 8) & 255) / 255,
      blue: CGFloat(v & 255) / 255, alpha: 1)
  }
  if let i = Int(s), i >= 0, i < 256 {
    let hex: [Int] = [
      0x121212, 0xcd3131, 0x0dbc79, 0xe5e510, 0x2472c8, 0xbc3fbc, 0x11a8cd, 0xe5e5e5, 0x666666,
      0xf14c4c, 0x23d18b, 0xf5f543, 0x3b8eea, 0xd670d6, 0x29b8db, 0xffffff,
    ]
    if i < 16 { return ttyColor(String(format: "#%06x", hex[i]), fg) }
    if i >= 232 { return UIColor(white: CGFloat(8 + (i - 232) * 10) / 255, alpha: 1) }
    let x = i - 16
    let c: [CGFloat] = [0, 95, 135, 175, 215, 255].map { CGFloat($0) / 255 }
    return UIColor(red: c[x / 36], green: c[(x / 6) % 6], blue: c[x % 6], alpha: 1)
  }
  return fg ? .white : .black
}
final class GridCanvas: UIView {
  private static let imageCache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 48
    return cache
  }()
  var grid: Grid?
  var activateInput: (() -> Void)?
  override func accessibilityActivate() -> Bool {
    guard let activateInput else { return false }
    activateInput()
    return true
  }
  var cell: CGFloat = 8, row: CGFloat = 17
  var fontSize: CGFloat = 13
  var horizontalScale: CGFloat = 1
  var fitsWideGlyphs = false

  private func cachedImage(at filePath: String?) -> UIImage? {
    guard let filePath, !filePath.isEmpty else { return nil }
    let key = filePath as NSString
    if let hit = Self.imageCache.object(forKey: key) { return hit }
    let path = filePath.hasPrefix("file://") ? (URL(string: filePath)?.path ?? filePath) : filePath
    guard let img = UIImage(contentsOfFile: path) else { return nil }
    Self.imageCache.setObject(img, forKey: key)
    return img
  }

  private func boxFor(_ img: GridImage) -> CGRect {
    CGRect(
      x: CGFloat(img.col) * cell,
      y: CGFloat(img.row) * row,
      width: CGFloat(max(1, img.cols)) * cell,
      height: CGFloat(max(1, img.rows)) * row
    )
  }

  func imageHit(at point: CGPoint) -> GridImage? {
    guard let images = grid?.images, !images.isEmpty else { return nil }
    for img in images.reversed() {
      if boxFor(img).insetBy(dx: -4, dy: -4).contains(point) { return img }
    }
    return nil
  }
  override func draw(_ rect: CGRect) {
    guard let grid else { return }
    UIColor.black.setFill()
    UIRectFill(rect)
    let normal = UIFont.monospacedSystemFont(ofSize: fontSize, weight: .regular)
    let bold = UIFont.monospacedSystemFont(ofSize: fontSize, weight: .bold)
    let first = max(0, Int(floor(rect.minY / row)))
    let end = min(grid.lines.count, Int(ceil(rect.maxY / row)))
    for y in first..<max(first, end) {
      for span in grid.lines[y] {
        let x = CGFloat(span.x) * cell
        let top = CGFloat(y) * row
        let box = CGRect(x: x, y: top, width: CGFloat(span.width) * cell, height: row)
        guard box.intersects(rect) else { continue }
        let fg = ttyColor(span.fg, true)
        let bg = ttyColor(span.bg, false)
        (span.inverse ? fg : bg).setFill()
        let scale = max(1, contentScaleFactor)
        let fillLeft = floor(box.minX * scale) / scale
        let fillRight = ceil(box.maxX * scale) / scale
        UIRectFill(CGRect(x: fillLeft, y: top, width: max(box.width, fillRight - fillLeft), height: row))
        let context = UIGraphicsGetCurrentContext()
        context?.saveGState()
        context?.clip(to: box)
        let text = span.text as NSString
        let attributes: [NSAttributedString.Key: Any] = [
          .font: span.bold ? bold : normal, .foregroundColor: span.inverse ? bg : fg, .ligature: 0,
        ]
        var glyphScale: CGFloat = 1
        if fitsWideGlyphs, span.width == 2, span.text.count == 1 {
          // The emoji fallback font can be wider than two monospaced cells.
          let advance = text.size(withAttributes: attributes).width * horizontalScale
          if advance > box.width { glyphScale = box.width / advance }
        }
        var origin = box.origin
        if horizontalScale != 1 || glyphScale != 1 {
          context?.translateBy(x: x, y: top + row * (1 - glyphScale) / 2)
          context?.scaleBy(x: horizontalScale * glyphScale, y: glyphScale)
          origin = .zero
        }
        text.draw(at: origin, withAttributes: attributes)
        context?.restoreGState()
      }
    }
    if let images = grid.images, !images.isEmpty {
      let context = UIGraphicsGetCurrentContext()
      for img in images {
        let box = boxFor(img)
        guard box.intersects(rect) else { continue }
        let insetBox = box.insetBy(dx: 2, dy: 2)
        guard insetBox.width >= 8, insetBox.height >= 8 else { continue }
        context?.saveGState()
        if let uiImage = cachedImage(at: img.filePath), uiImage.size.width > 0, uiImage.size.height > 0 {
          let scale = min(insetBox.width / uiImage.size.width, insetBox.height / uiImage.size.height)
          let drawSize = CGSize(width: uiImage.size.width * scale, height: uiImage.size.height * scale)
          let drawRect = CGRect(
            x: insetBox.minX,
            y: insetBox.minY + (insetBox.height - drawSize.height) / 2,
            width: drawSize.width,
            height: drawSize.height
          )
          let clipPath = UIBezierPath(roundedRect: drawRect, cornerRadius: 6)
          clipPath.addClip()
          UIColor(white: 0.12, alpha: 1).setFill()
          UIRectFill(drawRect)
          uiImage.draw(in: drawRect)
          UIColor.white.withAlphaComponent(0.18).setStroke()
          clipPath.lineWidth = 1
          clipPath.stroke()
        } else {
          let clipPath = UIBezierPath(roundedRect: insetBox, cornerRadius: 6)
          UIColor(white: 0.13, alpha: 1).setFill()
          clipPath.fill()
          UIColor.white.withAlphaComponent(0.15).setStroke()
          clipPath.lineWidth = 0.75
          clipPath.stroke()
          let label = ("🖼 " + img.name) as NSString
          let attrs: [NSAttributedString.Key: Any] = [
            .font: UIFont.monospacedSystemFont(ofSize: max(10, min(12, fontSize)), weight: .medium),
            .foregroundColor: UIColor(white: 0.72, alpha: 1),
          ]
          let size = label.size(withAttributes: attrs)
          let origin = CGPoint(
            x: insetBox.minX + max(8, (insetBox.width - size.width) / 2),
            y: insetBox.minY + max(4, (insetBox.height - size.height) / 2)
          )
          clipPath.addClip()
          label.draw(at: origin, withAttributes: attrs)
        }
        context?.restoreGState()
      }
    }
    if grid.cursorVisible != false, grid.cursorX >= 0, grid.cursorX < grid.columns,
      grid.cursorY >= 0, grid.cursorY < grid.rows
    {
      UIColor.white.withAlphaComponent(0.55).setFill()
      UIRectFill(
        CGRect(
          x: CGFloat(grid.cursorX) * cell, y: CGFloat(grid.cursorY) * row, width: cell, height: row)
      )
    }
  }
}

private final class TTYField: UITextView {
  var emptyDelete: (() -> Void)?
  override func deleteBackward() {
    if markedTextRange == nil && text.isEmpty { emptyDelete?() } else { super.deleteBackward() }
  }
}
@objc(PFGridScroll) final class PFGridScroll: UIScrollView, UITextViewDelegate {
  private enum WidthMode: String { case auto, original, fit, reflow }
  private struct LayoutMetrics: Equatable {
    let columns: Int
    let rows: Int
    let width: CGFloat
    let mode: WidthMode
    let fontScale: CGFloat
  }
  private var widthMode = WidthMode.auto
  private var activeMode = WidthMode.reflow
  private var fontScale: CGFloat = 1
  private var layoutWidth: CGFloat?
  private var lastMetrics: LayoutMetrics?
  private var sourceGrid: Grid?
  private let field = TTYField()
  private lazy var doubleTap: UITapGestureRecognizer = {
    let gesture = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap(_:)))
    gesture.numberOfTapsRequired = 2
    gesture.isEnabled = false
    return gesture
  }()
  @objc var committed: ((String) -> Void)?
  @objc var inputTapped: ((String) -> Void)?
  @objc var inputBlurred: ((String) -> Void)?
  @objc var imageTapped: ((String, String) -> Void)?
  @objc var viewportChanged: ((String, Int, Int) -> Void)?
  private var reportedViewport: CGSize?
  @objc var positionChanged: ((String, CGPoint) -> Void)?
  private var owner = ""
  private var restoreOffset: CGPoint?
  private var lastReport: CFTimeInterval = 0
  private var lastBoundsHeight: CGFloat = 0
  private var pinBottomUntil: CFTimeInterval = 0
  private var keyboardObservers: [NSObjectProtocol] = []

  private func resolvedMode(for grid: Grid?) -> WidthMode {
    guard widthMode == .auto else { return widthMode }
    guard let grid else { return .reflow }
    if let size = viewportSize, grid.columns == Int(size.width), grid.rows == Int(size.height) {
      return .fit
    }
    return grid.prefers2DGrid ? .fit : .reflow
  }

  private func resetZoom() {
    if zoomScale != 1 { setZoomScale(1, animated: false) }
    canvas.transform = .identity
    let screenScale = window?.screen.scale ?? UIScreen.main.scale
    if abs(canvas.contentScaleFactor - screenScale) > 0.01 {
      canvas.contentScaleFactor = screenScale
    }
  }

  // Measure the same unzoomed glyphs and row height used to paint a negotiated frame.
  private var basePointSize: CGFloat {
    UIFontMetrics.default.scaledValue(for: widthMode == .auto ? 11.25 : 13) * fontScale
  }

  private func rowHeight(_ font: UIFont) -> CGFloat {
    guard widthMode == .auto else { return ceil(font.lineHeight) }
    let scale = window?.screen.scale ?? UIScreen.main.scale
    return ceil(font.lineHeight * scale) / scale
  }

  private var viewportSize: CGSize? {
    guard bounds.width > 0, bounds.height > 0 else { return nil }
    let font = UIFont.monospacedSystemFont(ofSize: basePointSize, weight: .regular)
    let cell = ("M" as NSString).size(withAttributes: [.font: font]).width
    let columns = floor(bounds.width / cell)
    let rows = floor(bounds.height / rowHeight(font))
    guard columns >= 2, rows >= 1 else { return nil }
    return CGSize(width: min(512, columns), height: min(256, rows))
  }

  private var isVisibleOnScreen: Bool {
    guard window != nil, !isHidden, alpha > 0.01 else { return false }
    var current: UIView? = superview
    while let view = current {
      if view.isHidden || view.alpha <= 0.01 { return false }
      current = view.superview
    }
    return true
  }

  private func scrollToBottom(animated: Bool) {
    guard canvas.grid != nil, bounds.height > 0 else { return }
    let maxY = max(0, contentSize.height * zoomScale - bounds.height)
    if abs(contentOffset.y - maxY) > 0.5 {
      setContentOffset(CGPoint(x: contentOffset.x, y: maxY), animated: animated)
    }
    if activeMode == .reflow { updateCanvasFrame() }
    reportPosition()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let oldHeight = lastBoundsHeight
    let wasAtBottom =
      oldHeight > 0 && contentSize.height > 0
      && (contentSize.height * zoomScale - oldHeight - contentOffset.y) <= max(24, canvas.row * 2)
    lastBoundsHeight = bounds.height
    if !owner.isEmpty, let size = viewportSize, reportedViewport != size {
      reportedViewport = size
      viewportChanged?(owner, Int(size.width), Int(size.height))
      layoutWidth = nil
    }
    if zoomScale == 1 && (layoutWidth == nil || (activeMode != .original && layoutWidth != bounds.width)) {
      updateGridLayout()
    }
    restorePosition()
    if !isDragging && !isDecelerating
      && (CACurrentMediaTime() < pinBottomUntil || (oldHeight > bounds.height + 1 && wasAtBottom))
    {
      scrollToBottom(animated: false)
    }
    if activeMode == .reflow { updateCanvasFrame() }
  }

  private func restorePosition() {
    guard let point = restoreOffset, canvas.grid != nil, bounds.width > 0, bounds.height > 0 else { return }
    restoreOffset = nil
    let x = min(max(0, point.x), max(0, contentSize.width - bounds.width))
    let y = min(max(0, point.y), max(0, contentSize.height - bounds.height))
    setContentOffset(CGPoint(x: x, y: y), animated: false)
  }

  private func reportPosition() {
    guard !owner.isEmpty, canvas.grid != nil, restoreOffset == nil else { return }
    positionChanged?(owner, contentOffset)
    lastReport = CACurrentMediaTime()
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if (isDragging || isDecelerating) && CACurrentMediaTime() - lastReport > 0.15 { reportPosition() }
  }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate: Bool) { reportPosition() }
  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { reportPosition() }
  func viewForZooming(in scrollView: UIScrollView) -> UIView? {
    activeMode == .reflow ? nil : canvas
  }
  func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
    guard activeMode != .reflow else { return }
    let screenScale = window?.screen.scale ?? UIScreen.main.scale
    let targetScale = min(screenScale * 3.5, max(screenScale, screenScale * scale))
    if abs(canvas.contentScaleFactor - targetScale) > 0.1 {
      canvas.contentScaleFactor = targetScale
      canvas.setNeedsDisplay()
    }
    reportPosition()
  }

  @objc private func handleDoubleTap(_ gesture: UITapGestureRecognizer) {
    guard activeMode != .reflow, canvas.grid != nil else { return }
    if zoomScale > 1.05 {
      setZoomScale(1.0, animated: true)
      return
    }
    let point = gesture.location(in: canvas)
    let targetScale: CGFloat = 2.0
    let w = bounds.width / targetScale
    let h = bounds.height / targetScale
    zoom(to: CGRect(x: point.x - w / 2, y: point.y - h / 2, width: w, height: h), animated: true)
  }

  @objc func keyboard(_ enabled: Bool) {
    if enabled && window != nil {
      pinBottomUntil = max(pinBottomUntil, CACurrentMediaTime() + 0.75)
      field.becomeFirstResponder()
      DispatchQueue.main.async { [weak self] in
        guard let self, self.isVisibleOnScreen else { return }
        self.scrollToBottom(animated: true)
      }
    } else {
      field.resignFirstResponder()
      field.text = ""
    }
  }
  func textViewDidChange(_ textView: UITextView) {
    guard field.markedTextRange == nil, !field.text.isEmpty else { return }
    let input = field.text ?? ""
    field.text = ""
    committed?(input)
  }
  func textViewDidEndEditing(_ textView: UITextView) { inputBlurred?(owner) }
  @objc private func requestInput(_ gesture: UITapGestureRecognizer? = nil) {
    if let gesture, let hit = canvas.imageHit(at: gesture.location(in: canvas)) {
      imageTapped?(owner, hit.mediaId)
      return
    }
    inputTapped?(owner)
  }
  private let canvas = GridCanvas()
  override init(frame: CGRect) {
    super.init(frame: frame)
    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: PFGridScroll, _: UITraitCollection) in
      view.lastMetrics = nil
      view.layoutWidth = nil
      view.setNeedsLayout()
    }
    backgroundColor = .black
    bounces = false
    bouncesZoom = true
    minimumZoomScale = 1.0
    maximumZoomScale = 1.0
    delegate = self
    let tap = UITapGestureRecognizer(target: self, action: #selector(requestInput(_:)))
    tap.require(toFail: panGestureRecognizer)
    tap.require(toFail: doubleTap)
    addGestureRecognizer(doubleTap)
    addGestureRecognizer(tap)
    canvas.accessibilityTraits = .button
    canvas.activateInput = { [weak self] in self?.requestInput() }
    addSubview(canvas)
    field.backgroundColor = .clear
    field.textColor = .clear
    field.tintColor = .clear
    field.autocorrectionType = .no
    field.autocapitalizationType = .none
    field.smartQuotesType = .no
    field.smartDashesType = .no
    field.frame = CGRect(x: 0, y: 0, width: 2, height: 2)
    field.delegate = self
    field.emptyDelete = { [weak self] in self?.committed?("\u{7f}") }
    addSubview(field)
    let center = NotificationCenter.default
    keyboardObservers = [
      center.addObserver(
        forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main
      ) { [weak self] _ in
        guard let self, self.isVisibleOnScreen else { return }
        self.pinBottomUntil = max(self.pinBottomUntil, CACurrentMediaTime() + 0.75)
        DispatchQueue.main.async { [weak self] in
          guard let self, self.isVisibleOnScreen else { return }
          self.scrollToBottom(animated: true)
        }
      },
      center.addObserver(
        forName: UIResponder.keyboardDidShowNotification, object: nil, queue: .main
      ) { [weak self] _ in
        guard let self, self.isVisibleOnScreen else { return }
        self.pinBottomUntil = max(self.pinBottomUntil, CACurrentMediaTime() + 0.45)
        self.scrollToBottom(animated: true)
      },
    ]
  }
  deinit {
    let center = NotificationCenter.default
    for observer in keyboardObservers { center.removeObserver(observer) }
  }
  required init?(coder: NSCoder) { fatalError("init(coder:)") }

  @objc func applyLayoutMode(_ mode: String, fontScale scale: CGFloat) {
    let mode = WidthMode(rawValue: mode) ?? .auto
    let scale = scale.isFinite ? min(1.6, max(0.7, scale)) : 1
    guard mode != widthMode || scale != fontScale else { return }
    widthMode = mode
    fontScale = scale
    layoutWidth = nil
    lastMetrics = nil
    setNeedsLayout()
  }

  @objc func applyInputLabel(_ input: String, screenLabel: String) {
    field.accessibilityLabel = input
    canvas.accessibilityLabel = screenLabel
  }

  @objc func applyFrame(_ json: String, owner nextOwner: String, offset: CGPoint) {
    if nextOwner != owner {
      owner = nextOwner
      reportedViewport = nil
      setNeedsLayout()
      restoreOffset = offset
      lastMetrics = nil
      resetZoom()
      setContentOffset(.zero, animated: false)
    }
    sourceGrid = try? JSONDecoder().decode(Grid.self, from: Data(json.utf8))
    canvas.isAccessibilityElement = true
    canvas.accessibilityValue = sourceGrid?.lines.map {
      $0.map(\.text).joined().trimmingCharacters(in: .whitespaces)
    }.filter { !$0.isEmpty }.joined(separator: "\n")
    updateGridLayout()
    restorePosition()
  }

  private func updateGridLayout() {
    let nextMode = resolvedMode(for: sourceGrid)
    if nextMode != activeMode {
      resetZoom()
      activeMode = nextMode
      lastMetrics = nil
      maximumZoomScale = nextMode == .reflow ? 1.0 : 3.5
      doubleTap.isEnabled = nextMode != .reflow
      showsHorizontalScrollIndicator = nextMode != .reflow
      contentInsetAdjustmentBehavior = nextMode == .reflow ? .never : .automatic
    }
    let width = bounds.width
    if activeMode == .reflow && width <= 0 {
      // Fabric can supply a snapshot before measuring the view. Keep the
      // source for layoutSubviews, and defer scroll restoration until then.
      layoutWidth = nil
      lastMetrics = nil
      canvas.grid = nil
      if contentSize != .zero { contentSize = .zero }
      updateCanvasFrame()
      return
    }
    if let sourceGrid, activeMode != .reflow, width > 0 {
      let metrics = LayoutMetrics(
        columns: sourceGrid.columns,
        rows: sourceGrid.rows,
        width: width,
        mode: activeMode,
        fontScale: fontScale
      )
      if metrics == lastMetrics {
        // Preserve active pinch-zoom and pan position across live TUI frame updates.
        let prepared = sourceGrid.withInlineImages()
        if prepared.rows == canvas.grid?.rows {
          canvas.grid = prepared
          canvas.setNeedsDisplay()
          return
        }
      }
      resetZoom()
      lastMetrics = metrics
    } else {
      lastMetrics = nil
    }
    layoutWidth = width
    let baseSize = basePointSize
    var font = UIFont.monospacedSystemFont(ofSize: baseSize, weight: .regular)
    let baseCell = ("M" as NSString).size(withAttributes: [.font: font]).width
    var cell = baseCell
    var naturalCell = baseCell
    var grid = sourceGrid
    if let sourceGrid, width > 0 {
      switch activeMode {
      case .original, .auto:
        grid = sourceGrid.withInlineImages()
      case .fit:
        grid = sourceGrid.withInlineImages()
        guard sourceGrid.columns > 0 else { break }
        let columns = CGFloat(sourceGrid.columns)
        let ratio = width / (columns * baseCell)
        let size = min(baseSize, max(4.5, baseSize * ratio))
        font = UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
        naturalCell = ("M" as NSString).size(withAttributes: [.font: font]).width
        // Keep exact width fit even on ultra-wide desktop terminals; pinch-zoom handles close reading.
        cell = min(naturalCell, width / columns)
      case .reflow:
        // Even a narrow viewport needs room for one whole double-width glyph.
        let maxCols = max(2, Int(floor(width / baseCell)))
        grid = sourceGrid.reflowed(to: maxCols)
        cell = min(baseCell, width / CGFloat(maxCols))
      }
    }
    canvas.grid = grid
    canvas.fontSize = font.pointSize
    canvas.horizontalScale = cell / naturalCell
    canvas.fitsWideGlyphs = activeMode != .original
    canvas.cell = cell
    canvas.row = activeMode == .reflow ? ceil(font.lineHeight) + 1 : rowHeight(font)
    let gridWidth = CGFloat(grid?.columns ?? 0) * cell
    let contentWidth: CGFloat
    switch activeMode {
    case .original, .auto: contentWidth = gridWidth
    case .fit: contentWidth = min(width, gridWidth)
    case .reflow: contentWidth = width
    }
    contentSize = CGSize(width: contentWidth, height: CGFloat(grid?.rows ?? 0) * canvas.row)
    if activeMode != .original && contentOffset.x != 0 {
      setContentOffset(CGPoint(x: 0, y: contentOffset.y), animated: false)
    }
    if restoreOffset == nil && !isDragging && !isDecelerating
      && CACurrentMediaTime() < pinBottomUntil
    {
      scrollToBottom(animated: false)
    }
    updateCanvasFrame()
    canvas.setNeedsDisplay()
  }

  private func updateCanvasFrame() {
    var region = CGRect(origin: .zero, size: contentSize)
    if activeMode == .reflow {
      // A single bitmap for the entire reflow can exceed the texture limit.
      // Back the visible page and the next page for continuous scrolling.
      let height = bounds.height
      if height > 0 {
        let pageTop = floor(max(0, bounds.minY) / height) * height
        region.origin.y = min(pageTop, contentSize.height)
        region.size.height = min(2 * height, contentSize.height - region.minY)
      } else {
        region.size.height = 0
      }
    }
    guard canvas.frame != region || canvas.bounds != region else { return }
    canvas.frame = region
    canvas.bounds = region
    canvas.setNeedsDisplay()
  }
}
