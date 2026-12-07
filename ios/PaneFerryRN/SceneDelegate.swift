import React
import ReactAppDependencyProvider
import React_RCTAppDelegate
import UIKit
import UserNotifications

enum FerryLaunchCover {
  static weak var view: UIView?

  static func dismiss() {
    view?.removeFromSuperview()
    view = nil
  }
}

class SceneDelegate: RCTDefaultReactNativeFactoryDelegate, UIWindowSceneDelegate {
  var window: UIWindow?
  var reactNativeFactory: RCTReactNativeFactory?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else {
      return
    }

    FerryInbox.link = connectionOptions.urlContexts.first?.url
    if let event = connectionOptions.notificationResponse?.notification.request.content.userInfo["event"] as? String {
      FerryInbox.event = event
    }
    dependencyProvider = RCTAppDependencyProvider()
    reactNativeFactory = RCTReactNativeFactory(delegate: self)
    window = UIWindow(windowScene: windowScene)
    window?.backgroundColor = .systemBackground

    #if DEBUG
      let devMenuConfiguration = RCTDevMenuConfiguration(
        devMenuEnabled: true,
        shakeGestureEnabled: true,
        keyboardShortcutsEnabled: true
      )
      reactNativeFactory?.devMenuConfiguration = devMenuConfiguration
    #endif

    reactNativeFactory?.startReactNative(
      withModuleName: "PaneFerryRN",
      in: window,
      connectionOptions: connectionOptions
    )
    installLaunchCover()
  }

  private func installLaunchCover() {
    guard let window,
      Bundle.main.url(forResource: "LaunchScreen", withExtension: "storyboardc") != nil,
      let cover = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()?.view
    else { return }
    cover.frame = window.bounds
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    cover.isUserInteractionEnabled = false
    cover.accessibilityElementsHidden = true
    window.addSubview(cover)
    FerryLaunchCover.view = cover
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    guard FerryInbox.supportsPush, FerryInbox.pushToken == nil else { return }
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral:
        DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
      default:
        break
      }
    }
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    FerryInbox.link = URLContexts.first?.url
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    RCTLinkingManager.scene(scene, continue: userActivity)
  }

  override func bundleURL() -> URL? {
    #if DEBUG
      RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
    #else
      Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}
