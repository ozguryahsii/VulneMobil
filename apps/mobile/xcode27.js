// Expo SDK 54 predates Xcode 27, which refuses two things in its projects. ios/ is
// generated, so both are corrected here. Remove this file with Expo SDK 58 or newer.
const {
  withAppDelegate,
  withInfoPlist,
  withPodfile,
} = require("expo/config-plugins");

// 1. Some pods' resource bundles ask for iOS 9 to 13. Xcode 27 builds for 15 and newer.
const targets = `
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |config|
        minimum = config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        next unless minimum && Gem::Version.new(minimum) < Gem::Version.new('15.1')
        config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1'
      end
    end
`;

// 2. Apps without a scene are closed at launch. The window made by the app delegate moves
// into the scene, and events that iOS now sends to the scene go on to the app delegate.
const scene = `
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var wasActive = false
  private let application = UIApplication.shared
  private var app: AppDelegate? { application.delegate as? AppDelegate }

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let scene = scene as? UIWindowScene, let window = app?.window else { return }
    window.windowScene = scene
    window.frame = scene.coordinateSpace.bounds
    self.window = window
    window.makeKeyAndVisible()
    self.scene(scene, openURLContexts: connectionOptions.urlContexts)
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    for context in contexts {
      _ = app?.application(application, open: context.url, options: [:])
    }
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    // Also called at launch, which the app delegate does not expect.
    if wasActive { app?.applicationWillEnterForeground(application) }
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    wasActive = true
    app?.applicationDidBecomeActive(application)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    app?.applicationWillResignActive(application)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    app?.applicationDidEnterBackground(application)
  }
}
`;

module.exports = (config) => {
  config = withPodfile(config, (c) => {
    const end = /(react_native_post_install\([\s\S]*?\n {4}\)\n)/;
    if (!end.test(c.modResults.contents))
      throw Error("xcode27: post_install not found in the Podfile");
    c.modResults.contents = c.modResults.contents.replace(
      end,
      (found) => found + targets,
    );
    return c;
  });
  config = withAppDelegate(config, (c) => {
    if (!c.modResults.contents.includes("var window: UIWindow?"))
      throw Error("xcode27: unexpected AppDelegate");
    c.modResults.contents += scene;
    return c;
  });
  return withInfoPlist(config, (c) => {
    c.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: "Default Configuration",
            UISceneDelegateClassName: "$(PRODUCT_MODULE_NAME).SceneDelegate",
          },
        ],
      },
    };
    return c;
  });
};
