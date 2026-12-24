// Expo inlines EXPO_PUBLIC values while compiling, so each set of flags is its own run.
const suite = process.env.VM_TRIAL_ORIGIN
  ? "trial"
  : process.env.EXPO_PUBLIC_TRIAL
    ? process.env.EXPO_PUBLIC_API_URL
      ? "server"
      : "signin"
    : process.env.EXPO_PUBLIC_API_URL
      ? "store"
      : "ios";
module.exports = {
  preset: "jest-expo/ios",
  testMatch: ["**/" + suite + ".test.js"].concat(
    // The signed-in screens as the store version runs them.
    suite === "store" ? ["**/live.test.js"] : [],
  ),
  setupFiles: ["./jest.phone.js"],
  testTimeout: 40000,
};
