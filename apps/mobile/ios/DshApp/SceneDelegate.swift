import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import UIKit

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

    dependencyProvider = RCTAppDependencyProvider()
    reactNativeFactory = RCTReactNativeFactory(delegate: self)
    window = UIWindow(windowScene: windowScene)
    
    #if DEBUG
    let devMenuConfiguration = RCTDevMenuConfiguration(
      devMenuEnabled: true,
      shakeGestureEnabled: true,
      keyboardShortcutsEnabled: true
    )
    reactNativeFactory?.devMenuConfiguration = devMenuConfiguration
    #endif
    
    reactNativeFactory?.startReactNative(
      withModuleName: "DshApp",
      in: window,
      connectionOptions: connectionOptions
    )

   
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts where context.url.isFileURL {
      SceneDelegate.enqueueSharedFile(context.url)
    }
    RCTLinkingManager.scene(scene, openURLContexts: URLContexts)
  }

  /// 把「用其他应用打开」的文件加入待读取队列（UserDefaults），由 DshSystemModule 拉取。
  private static func enqueueSharedFile(_ url: URL) {
    guard url.isFileURL else { return }
    let defaults = UserDefaults.standard
    var items = defaults.array(forKey: "dsh_pending_shared_files") as? [[String: Any]] ?? []
    let path = url.path
    let name = url.lastPathComponent
    var size = 0
    if let attributes = try? FileManager.default.attributesOfItem(atPath: path),
      let number = attributes[.size] as? NSNumber
    {
      size = number.intValue
    }
    items.append([
      "path": path,
      "name": name,
      "mimeType": SceneDelegate.mimeType(for: url.pathExtension.lowercased()),
      "size": NSNumber(value: size),
      "receivedAt": NSNumber(value: Int(Date().timeIntervalSince1970 * 1000)),
    ])
    defaults.set(items, forKey: "dsh_pending_shared_files")
  }

  private static func mimeType(for ext: String) -> String {
    switch ext {
    case "pdf": return "application/pdf"
    case "png": return "image/png"
    case "jpg", "jpeg": return "image/jpeg"
    case "gif": return "image/gif"
    case "webp": return "image/webp"
    case "mp4": return "video/mp4"
    case "mov": return "video/quicktime"
    case "mp3": return "audio/mpeg"
    case "m4a": return "audio/mp4"
    case "txt", "md": return "text/plain"
    case "zip": return "application/zip"
    default: return "application/octet-stream"
    }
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
