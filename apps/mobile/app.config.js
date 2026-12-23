const trial = process.env.EXPO_PUBLIC_TRIAL === "1";
// A free Apple ID cannot sign Sign in with Apple or push notifications, so
// trial builds for one (VM_PAID_TEAM=0) leave them out.
const free = trial && process.env.VM_PAID_TEAM === "0";
const { withEntitlementsPlist } = require("expo/config-plugins");
const withoutPaidCapabilities = (config) =>
  withEntitlementsPlist(config, (c) => {
    delete c.modResults["aps-environment"];
    delete c.modResults["com.apple.developer.applesignin"];
    return c;
  });
// Without a server address the trial server is the user's own Mac, reached over plain HTTP on the local
// network. NSAllowsLocalNetworking covers .local names; since iOS 17 private
// addresses need their own entries.
const localNetwork = {
  NSLocalNetworkUsageDescription:
    "VulneMobil, aynı ağdaki Mac'inde çalışan deneme sunucusuna bağlanır.",
  NSAppTransportSecurity: {
    NSAllowsArbitraryLoads: false,
    NSAllowsLocalNetworking: true,
    NSExceptionDomains: Object.fromEntries(
      [
        "127.0.0.0/8",
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "169.254.0.0/16",
      ].map((range) => [range, { NSExceptionAllowsInsecureHTTPLoads: true }]),
    ),
  },
};
module.exports = {
  name: "VulneMobil",
  slug: "vulnemobil",
  scheme: "vulnemobil",
  platforms: ["ios"],
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier:
      process.env.VM_BUNDLE_ID ||
      (trial ? "com.vulnemobil.deneme" : "com.vulnemobil.app"),
    usesAppleSignIn: !free,
    // Preselects the team in Xcode.
    ...(process.env.VM_APPLE_TEAM_ID
      ? { appleTeamId: process.env.VM_APPLE_TEAM_ID }
      : {}),
    infoPlist: {
      // Lets Apple's and Google's buttons follow the phone's language.
      CFBundleDevelopmentRegion: "tr",
      CFBundleLocalizations: ["tr", "en"],
      ...(trial && !process.env.EXPO_PUBLIC_API_URL ? localNetwork : {}),
    },
  },
  plugins: [
    ...(free ? [withoutPaidCapabilities] : []),
    "expo-router",
    [
      "expo-splash-screen",
      {
        image: "../../assets/splash.png",
        imageWidth: 180,
        backgroundColor: "#01072a",
      },
    ],
    "expo-apple-authentication",
    "expo-notifications",
    "expo-secure-store",
    "./xcode27",
  ],
  icon: "../../assets/icon.png",
};
