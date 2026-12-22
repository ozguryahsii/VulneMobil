module.exports = {
  preset: "jest-expo/ios",
  testMatch: [
    process.env.VM_TRIAL_ORIGIN ? "**/trial.test.js" : "**/ios.test.js",
  ],
  testTimeout: 40000,
};
