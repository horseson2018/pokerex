import LocalAuthentication
import Photos
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import UserNotifications
import os

typealias PFCallback = (String?, String?) -> Void

@objc(PFCore) final class PFCore: NSObject {
  private let lock = NSLock()
  private var links: [String: Link] = [:]
  private let storage = PFStorage()
  private let discovery = Nearby()
  @MainActor private var imagePicker: PFImagePickerDelegate?
  @MainActor private var filePicker: PFFilePickerDelegate?
  private var backgroundObserver: NSObjectProtocol?
  override init() {
    super.init()
    backgroundObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
    ) { [storage] _ in
      var task: UIBackgroundTaskIdentifier = .invalid
      task = UIApplication.shared.beginBackgroundTask(withName: "PaneFerry storage")
      storage.queue.async {
        try? storage.flush()
        DispatchQueue.main.async {
          if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
        }
      }
    }
  }
  deinit {
    if let backgroundObserver { NotificationCenter.default.removeObserver(backgroundObserver) }
  }
  @objc func open(_ address: String, pin: String, slot: String, reply: @escaping PFCallback) {
    run(reply) {
      guard UUID(uuidString: slot) != nil else { throw FerryError("设备身份无效") }
      let link = try Link(address, pin: pin.isEmpty ? nil : pin, slot: slot)
      if !pin.isEmpty { _ = try await link.post("identity", [:]) }
      let id = UUID().uuidString
      self.lock.withLock { self.links[id] = link }
      return id
    }
  }
  @objc func close(_ id: String) { _ = lock.withLock { links.removeValue(forKey: id) } }
  private func link(_ id: String) throws -> Link {
    guard let link = lock.withLock({ links[id] }) else { throw FerryError("连接已关闭") }
    return link
  }
  private func run(_ cb: @escaping PFCallback, _ operation: @escaping () async throws -> String) {
    Task {
      do { cb(try await operation(), nil) } catch {
        cb(
          nil,
          error is URLError ? "NETWORK " + error.localizedDescription : error.localizedDescription)
      }
    }
  }
  private func json(_ value: Any) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: value), as: UTF8.self)
  }
  @objc func pair(_ id: String, token: String, reply: @escaping PFCallback) {
    run(reply) {
      let result = try await self.link(id).pairing(name: UIDevice.current.name, token: token)
      return try self.json([
        "handle": result.handle, "code": result.code, "mac": result.mac, "pin": result.pin,
      ])
    }
  }
  @objc func status(_ id: String, transaction: String, reply: @escaping PFCallback) {
    run(reply) {
      try self.json(try await self.link(id).post("pair/status", ["handle": transaction]))
    }
  }
  @objc func rpc(_ id: String, request: String, reply: @escaping PFCallback) {
    run(reply) {
      guard let args = try JSONSerialization.jsonObject(with: Data(request.utf8)) as? Object else {
        throw FerryError("请求无效")
      }
      return try self.json(try await self.link(id).post("rpc", args))
    }
  }
  @objc func removeIdentity(_ slot: String) {
    if UUID(uuidString: slot) != nil { PhoneIdentity.remove(slot) }
  }
  @objc func nearby(_ enabled: Bool, reply: @escaping PFCallback) {
    DispatchQueue.main.async {
      if enabled { self.discovery.start() } else { self.discovery.stop() }
      do {
        reply(
          try self.json([
            "hosts": self.discovery.hosts, "routes": self.discovery.routes,
            "error": self.discovery.error,
          ]), nil)
      } catch { reply(nil, error.localizedDescription) }
    }
  }
  @objc func scan(_ cancelTitle: String, reply: @escaping PFCallback) {
    DispatchQueue.main.async {
      guard
        var parent = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
          .flatMap({ $0.windows }).first(where: { $0.isKeyWindow })?.rootViewController
      else {
        reply(nil, "相机界面不可用")
        return
      }
      while let next = parent.presentedViewController { parent = next }
      let scanner = PFScanner()
      scanner.cancelTitle = cancelTitle
      scanner.modalPresentationStyle = .fullScreen
      scanner.completion = reply
      parent.present(scanner, animated: true)
    }
  }
  @objc func pickImages(_ maxCount: Int, reply: @escaping PFCallback) {
    DispatchQueue.main.async {
      self.presentImagePicker(maxCount, reply: reply)
    }
  }
  @MainActor private func pickerParent(_ reply: PFCallback) -> UIViewController? {
    guard imagePicker == nil && filePicker == nil else {
      reply(nil, "正在选择附件")
      return nil
    }
    guard var parent = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
      .first(where: { $0.activationState == .foregroundActive && $0.keyWindow != nil })?
      .keyWindow?.rootViewController
    else {
      reply(nil, "无法打开选择器")
      return nil
    }
    while let next = parent.presentedViewController { parent = next }
    guard parent.viewIfLoaded?.window != nil, !parent.isBeingDismissed else {
      reply(nil, "无法打开选择器")
      return nil
    }
    return parent
  }
  @objc func pickFiles(_ maxCount: Int, reply: @escaping PFCallback) {
    DispatchQueue.main.async {
      guard let parent = self.pickerParent(reply) else { return }
      let limit = max(1, min(maxCount, 4))
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
      picker.allowsMultipleSelection = limit > 1
      let delegate = PFFilePickerDelegate(limit: limit) { [weak self] value, error in
        self?.filePicker = nil
        reply(value, error)
      }
      self.filePicker = delegate
      picker.delegate = delegate
      picker.presentationController?.delegate = delegate
      parent.present(picker, animated: true)
    }
  }
  @MainActor private func presentImagePicker(_ maxCount: Int, reply: @escaping PFCallback) {
    guard let parent = pickerParent(reply) else { return }
    var configuration = PHPickerConfiguration()
    configuration.filter = .images
    configuration.selectionLimit = max(1, min(maxCount, 4))
    configuration.selection = .ordered
    configuration.preferredAssetRepresentationMode = .current
    let picker = PHPickerViewController(configuration: configuration)
    let delegate = PFImagePickerDelegate { [weak self] value, error in
      self?.imagePicker = nil
      reply(value, error)
    }
    imagePicker = delegate
    picker.delegate = delegate
    picker.presentationController?.delegate = delegate
    parent.present(picker, animated: true)
  }
  @objc func storage(
    _ action: String, key: String, value: String?, durable: Bool, reply: @escaping PFCallback
  ) {
    storage.queue.async {
      do {
        if action == "read" {
          reply(try self.storage.read(), nil)
          return
        }
        if action == "flush" {
          try self.storage.flush()
        } else {
          try self.storage.put(key, value, durable)
        }
        reply("ok", nil)
      } catch { reply(nil, error.localizedDescription) }
    }
  }
  @objc func markdown(_ text: String, reply: @escaping PFCallback) {
    run(reply) {
      let blocks = await ConversationBlock.parse(text)
      let result: [Object] = blocks.map { block in
        var b: Object = [
          "id": block.id, "quote": block.quoteDepth, "depth": block.listDepth,
          "marker": block.marker ?? "",
        ]
        func runs(_ a: AttributedString) -> [Object] {
          a.runs.map { r in
            let style = r.inlinePresentationIntent
            return [
              "text": String(a[r.range].characters),
              "bold": style?.contains(.stronglyEmphasized) == true,
              "italic": style?.contains(.emphasized) == true,
              "code": style?.contains(.code) == true, "link": r.link?.absoluteString ?? "",
            ]
          }
        }
        switch block.content {
        case .paragraph(let a):
          b["kind"] = "p"
          b["runs"] = runs(a)
        case .heading(let n, let a):
          b["kind"] = "h"
          b["level"] = n
          b["runs"] = runs(a)
        case .code(let lang, let body):
          b["kind"] = "code"
          b["language"] = lang ?? ""
          b["body"] = body
        case .divider: b["kind"] = "hr"
        }
        return b
      }
      return try self.json(result)
    }
  }
  private func mediaCacheDirectory() throws -> URL {
    let base = try FileManager.default.url(
      for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let dir = base.appendingPathComponent("pokerex-media", isDirectory: true)
    if !FileManager.default.fileExists(atPath: dir.path) {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return dir
  }
  @objc func cacheMedia(_ id: String, mime: String, base64: String, reply: @escaping PFCallback) {
    DispatchQueue.global(qos: .userInitiated).async {
      do {
        let safeId = id.replacingOccurrences(
          of: "[^A-Za-z0-9_.-]", with: "_", options: .regularExpression)
        guard !safeId.isEmpty, let data = Data(base64Encoded: base64), !data.isEmpty else {
          throw FerryError("图片编码无效")
        }
        let ext: String
        switch mime.lowercased() {
        case "image/jpeg", "image/jpg": ext = "jpg"
        case "image/webp": ext = "webp"
        case "image/gif": ext = "gif"
        default: ext = "png"
        }
        let dir = try self.mediaCacheDirectory()
        let file = dir.appendingPathComponent("\(safeId).\(ext)")
        try data.write(to: file, options: .atomic)
        // Best-effort LRU cap at 64 MB
        if let items = try? FileManager.default.contentsOfDirectory(
          at: dir, includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey],
          options: .skipsHiddenFiles)
        {
          var sized = items.compactMap { url -> (URL, Int, Date)? in
            guard let vals = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey]) else {
              return nil
            }
            return (url, vals.fileSize ?? 0, vals.contentModificationDate ?? .distantPast)
          }
          var total = sized.reduce(0) { $0 + $1.1 }
          if total > 64 * 1024 * 1024 {
            sized.sort { $0.2 < $1.2 }
            for entry in sized where total > 48 * 1024 * 1024 && entry.0 != file {
              try? FileManager.default.removeItem(at: entry.0)
              total -= entry.1
            }
          }
        }
        reply(file.absoluteString, nil)
      } catch {
        reply(nil, error.localizedDescription)
      }
    }
  }
  @objc func shareMedia(_ filePath: String, reply: @escaping PFCallback) {
    do {
      let dir = try mediaCacheDirectory().standardizedFileURL
      let rawURL = filePath.hasPrefix("file://")
        ? URL(string: filePath)
        : URL(fileURLWithPath: filePath)
      guard let url = rawURL?.standardizedFileURL,
        url.path.hasPrefix(dir.path + "/"),
        FileManager.default.fileExists(atPath: url.path)
      else {
        throw FerryError("图片文件暂不可用")
      }
      guard var parent = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
        .flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController
      else {
        throw FerryError("当前界面暂不支持分享")
      }
      while let next = parent.presentedViewController { parent = next }
      let activityItems: [Any] = [UIImage(contentsOfFile: url.path) ?? url]
      let sheet = UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
      if let pop = sheet.popoverPresentationController {
        pop.sourceView = parent.view
        pop.sourceRect = CGRect(
          x: parent.view.bounds.midX, y: parent.view.bounds.midY, width: 1, height: 1)
        pop.permittedArrowDirections = []
      }
      parent.present(sheet, animated: true) {
        reply("ok", nil)
      }
    } catch {
      reply(nil, error.localizedDescription)
    }
  }
  @objc func saveToPhotos(_ filePath: String, reply: @escaping PFCallback) {
    do {
      let dir = try mediaCacheDirectory().standardizedFileURL
      let rawURL = filePath.hasPrefix("file://")
        ? URL(string: filePath)
        : URL(fileURLWithPath: filePath)
      guard let url = rawURL?.standardizedFileURL,
        url.path.hasPrefix(dir.path + "/"),
        FileManager.default.fileExists(atPath: url.path)
      else {
        throw FerryError("图片文件暂不可用")
      }
      PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
        guard status == .authorized || status == .limited else {
          reply(nil, "请在系统设置中允许访问相册以保存图片")
          return
        }
        PHPhotoLibrary.shared().performChanges({
          PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)
        }) { success, error in
          if success {
            reply("ok", nil)
          } else {
            reply(nil, error?.localizedDescription ?? "保存图片失败")
          }
        }
      }
    } catch {
      reply(nil, error.localizedDescription)
    }
  }
  @objc func systemState(_ reply: @escaping PFCallback) {
    DispatchQueue.main.async {
      do {
        let result = try self.json([
          "url": FerryInbox.link?.absoluteString ?? "", "event": FerryInbox.event ?? "",
          "token": FerryInbox.pushToken ?? "", "push": FerryInbox.supportsPush,
        ])
        FerryInbox.link = nil
        FerryInbox.event = nil
        reply(result, nil)
      } catch { reply(nil, error.localizedDescription) }
    }
  }
  @objc func enablePush(_ reply: @escaping PFCallback) {
    guard FerryInbox.supportsPush else {
      reply(nil, "此构建通过首页提供提醒")
      return
    }
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) {
      allow, error in
      if let error {
        reply(nil, error.localizedDescription)
        return
      }
      guard allow else {
        reply(nil, "系统通知未授权，仍可在首页处理")
        return
      }
      DispatchQueue.main.async {
        UIApplication.shared.registerForRemoteNotifications()
        reply("ok", nil)
      }
    }
  }
  @objc func dismissLaunchCover() {
    DispatchQueue.main.async { FerryLaunchCover.dismiss() }
  }
  private let meter = FerryTransitionMeter()
  @objc func transition(_ ticket: String, phase: String, reduced: Bool) {
    DispatchQueue.main.async { self.meter.record(ticket, phase, reduced) }
  }
  @objc func haptic(_ style: String) {
    DispatchQueue.main.async {
      switch style {
      case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
      case "selection": UISelectionFeedbackGenerator().selectionChanged()
      case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
      case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
      case "error": UINotificationFeedbackGenerator().notificationOccurred(.error)
      default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
      }
    }
  }
  @objc func copyText(_ text: String) {
    DispatchQueue.main.async { UIPasteboard.general.string = text }
  }
  /// Reports the strongest device-owner authentication available, without prompting.
  @objc func biometry(_ reply: @escaping PFCallback) {
    DispatchQueue.main.async {
      let context = LAContext()
      var error: NSError?
      if context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) {
        switch context.biometryType {
        case .faceID: reply("faceID", nil)
        case .touchID: reply("touchID", nil)
        case .opticID: reply("opticID", nil)
        case .none: reply("passcode", nil)
        @unknown default: reply("passcode", nil)
        }
        return
      }
      let fallback = LAContext()
      reply(fallback.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) ? "passcode" : "none", nil)
    }
  }
  /// Prompts for Face ID / Touch ID / Optic ID with the device passcode as fallback. The reply is
  /// always a status word so JavaScript never has to parse localized system error text.
  @objc func authenticate(_ reason: String, reply: @escaping PFCallback) {
    DispatchQueue.main.async {
      let context = LAContext()
      var error: NSError?
      guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
        reply(PFCore.authStatus(error), nil)
        return
      }
      context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, error in
        reply(ok ? "success" : PFCore.authStatus(error), nil)
      }
    }
  }
  private static func authStatus(_ error: Error?) -> String {
    guard let error = error as? LAError else { return "failed" }
    switch error.code {
    case .userCancel, .systemCancel, .appCancel: return "cancel"
    case .userFallback: return "fallback"
    case .biometryLockout: return "lockout"
    case .passcodeNotSet, .biometryNotAvailable, .biometryNotEnrolled: return "unavailable"
    default: return "failed"
    }
  }
}

@MainActor private final class PFFilePickerDelegate: NSObject, UIDocumentPickerDelegate,
  UIAdaptivePresentationControllerDelegate
{
  private var completion: PFCallback?
  private let limit: Int
  init(limit: Int, completion: @escaping PFCallback) {
    self.limit = limit
    self.completion = completion
  }
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { cancel() }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { cancel() }
  private func cancel() {
    let callback = completion
    completion = nil
    callback?("[]", nil)
  }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    guard let callback = completion else { return }
    completion = nil
    Task {
      do {
        guard urls.count <= limit else { throw FerryError("还可选择 \(limit) 个附件") }
        let json = try await Self.readCopies(urls)
        callback(json, nil)
      } catch { callback(nil, error.localizedDescription) }
    }
  }
  @concurrent private static func readCopies(_ urls: [URL]) async throws -> String {
    let maxBytes = 4 * 1024 * 1024
    var files: [[String: Any]] = []
    for url in urls {
      let values = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
      guard values.isRegularFile == true else { throw FerryError("请选择文件") }
      guard (values.fileSize ?? 0) <= maxBytes else { throw FerryError("单个文件最多 4 MB") }
      let handle = try FileHandle(forReadingFrom: url)
      defer { try? handle.close() }
      let data = try handle.read(upToCount: maxBytes + 1) ?? Data()
      guard data.count <= maxBytes else { throw FerryError("单个文件最多 4 MB") }
      files.append(["name": url.lastPathComponent, "size": data.count,
        "mime": "application/octet-stream", "base64": data.base64EncodedString()])
    }
    return String(decoding: try JSONSerialization.data(withJSONObject: files, options: .withoutEscapingSlashes), as: UTF8.self)
  }
}

@MainActor private final class PFImagePickerDelegate: NSObject, PHPickerViewControllerDelegate,
  UIAdaptivePresentationControllerDelegate
{
  private var completion: PFCallback?

  init(completion: @escaping PFCallback) { self.completion = completion }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    guard let completion else { return }
    self.completion = nil
    completion("[]", nil)
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    guard let completion else { return }
    self.completion = nil
    picker.dismiss(animated: true) {
      guard !results.isEmpty else {
        completion("[]", nil)
        return
      }
      Task {
        do {
          let json = try await PickedImage.encode(results.map(\.itemProvider))
          completion(json, nil)
        } catch { completion(nil, error.localizedDescription) }
      }
    }
  }
}

private struct PickedImage: Encodable {
  let name: String
  let mime = "image/jpeg"
  let base64: Data // JSONEncoder encodes Data as a base64 string.
  let width: Int
  let height: Int
  let size: Int

  @MainActor static func encode(_ providers: [NSItemProvider]) async throws -> String {
    var images: [PickedImage] = []
    for (index, provider) in providers.enumerated() {
      let image = try await load(provider)
      let encoded = try await Task.detached(priority: .userInitiated) {
        try autoreleasepool { try jpeg(image, name: "image-\(index + 1).jpg") }
      }.value
      images.append(encoded)
    }
    return try await json(images)
  }

  @concurrent private static func json(_ images: [PickedImage]) async throws -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    return String(decoding: try encoder.encode(images), as: UTF8.self)
  }

  // Keep the provider on the picker actor. Both load calls deliver their
  // representations asynchronously on the provider's internal queue.
  @MainActor private static func load(_ provider: NSItemProvider) async throws -> UIImage {
    if provider.canLoadObject(ofClass: UIImage.self) {
      let image: UIImage? = await withCheckedContinuation { continuation in
        provider.loadObject(ofClass: UIImage.self) { object, _ in
          continuation.resume(returning: object as? UIImage)
        }
      }
      if let image { return image }
    }
    return try await withCheckedThrowingContinuation { continuation in
      provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, error in
        if let data, let image = UIImage(data: data) { continuation.resume(returning: image) }
        else { continuation.resume(throwing: error ?? FerryError("无法读取或解码图片")) }
      }
    }
  }

  private static func jpeg(_ image: UIImage, name: String) throws -> PickedImage {
    let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
    guard pixels.width.isFinite, pixels.height.isFinite, pixels.width > 0, pixels.height > 0
    else { throw FerryError("图片尺寸无效") }
    let longest = max(pixels.width, pixels.height)
    var edge = min(longest, 1600)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    format.preferredRange = .standard
    let limit = 1_200_000
    while true {
      let size = CGSize(
        width: max(1, floor(pixels.width * (edge / longest))),
        height: max(1, floor(pixels.height * (edge / longest))))
      let bounds = CGRect(origin: .zero, size: size)
      let rendered = UIGraphicsImageRenderer(size: size, format: format).image { context in
        UIColor.white.setFill()
        context.fill(bounds)
        image.draw(in: bounds)
      }
      for quality: CGFloat in [0.82, 0.68, 0.55] {
        guard let data = rendered.jpegData(compressionQuality: quality) else {
          throw FerryError("无法编码 JPEG 图片")
        }
        if data.count <= limit {
          return PickedImage(name: name, base64: data, width: Int(size.width),
            height: Int(size.height), size: data.count)
        }
      }
      // High-detail photos can still exceed the limit at the lowest quality.
      guard edge > 1 else { throw FerryError("无法将图片压缩至大小限制内") }
      edge = max(1, floor(edge * 0.75))
    }
  }
}

final class FerryTransitionMeter: NSObject {
  private let log = Logger(subsystem: "app.paneferry.rn", category: "ViewSwitch")
  private var ticket = "", reduced = false, completed = false
  private var start = 0.0, first = 0.0, previous = 0.0, gap = 0.0, frames = 0
  private var display: CADisplayLink?
  func record(_ next: String, _ phase: String, _ reduce: Bool) {
    if phase == "begin" {
      finish("interrupted")
      ticket = next
      reduced = reduce
      start = CACurrentMediaTime()
      previous = start
      completed = false
      first = 0
      gap = 0
      frames = 0
      display = CADisplayLink(target: self, selector: #selector(frame))
      display?.add(to: .main, forMode: .common)
    } else if next == ticket {
      if phase == "end" { completed = true } else { finish("interrupted") }
    }
  }
  @objc private func frame() {
    let now = CACurrentMediaTime()
    if frames == 0 { first = now - start }
    frames += 1
    gap = max(gap, now - previous)
    previous = now
    if completed { finish("completed") }
  }
  private func finish(_ reason: String) {
    guard display != nil else { return }
    let elapsed = (CACurrentMediaTime() - start) * 1000
    log.info(
      "switch status=\(reason, privacy: .public) reduced=\(self.reduced) frames=\(self.frames) firstMs=\(self.first * 1000) maxGapMs=\(self.gap * 1000) durationMs=\(elapsed)"
    )
    display?.invalidate()
    display = nil
    ticket = ""
  }
}
