const google = process.env.EXPO_PUBLIC_GOOGLE_SCHEME;
module.exports = {
  name: "VulneMobil",
  slug: "vulnemobil",
  scheme: "vulnemobil",
  platforms: ["ios"],
  userInterfaceStyle: "automatic",
  ios: { bundleIdentifier: "com.vulnemobil.app", usesAppleSignIn: true },
  plugins: [
    "expo-router",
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
