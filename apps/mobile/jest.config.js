// Expo inlines EXPO_PUBLIC values while compiling, so each set of flags is its own run.
const suite = process.env.VM_TRIAL_ORIGIN
  ? "trial"
  : process.env.EXPO_PUBLIC_TRIAL
    ? "signin"
    : "ios";
module.exports = {
  preset: "jest-expo/ios",
  testMatch: ["**/" + suite + ".test.js"],
  testTimeout: 40000,
};
