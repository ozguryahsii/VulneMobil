const google = process.env.EXPO_PUBLIC_GOOGLE_SCHEME;
const trial = process.env.EXPO_PUBLIC_TRIAL === "1";
// A free Apple ID cannot sign Sign in with Apple or push notifications, so
// trial builds leave them out unless VM_PAID_TEAM=1.
const free = trial && process.env.VM_PAID_TEAM !== "1";
const { withEntitlementsPlist } = require("expo/config-plugins");
const withoutPaidCapabilities = (config) =>
  withEntitlementsPlist(config, (c) => {
    delete c.modResults["aps-environment"];
    delete c.modResults["com.apple.developer.applesignin"];
    return c;
  });
// The trial server is the user's own Mac, reached over plain HTTP on the local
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
    ...(trial ? { infoPlist: localNetwork } : {}),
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
    ...(google
      ? [
          [
            "@react-native-google-signin/google-signin",
            { iosUrlScheme: google },
          ],
        ]
      : []),
  ],
  icon: "../../assets/icon.png",
};
