import UIKit
import UserNotifications

/// Scene callbacks can arrive before Hermes has mounted the RN root.
enum FerryInbox {
  static var link: URL?
  static var event: String?
  static var pushToken: String?
  static var supportsPush: Bool {
    Bundle.main.object(forInfoDictionaryKey: "PaneFerryPush") as? String == "YES"
  }
}
@main
class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    return true
  }
  func application(
    _ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data
  ) {
    FerryInbox.pushToken = token.map { String(format: "%02x", $0) }.joined()
  }
  func application(
    _ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error
  ) {
    NSLog("PaneFerry APNs registration failed: %@", error.localizedDescription)
  }
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    FerryInbox.event = response.notification.request.content.userInfo["event"] as? String
    completionHandler()
  }
}
