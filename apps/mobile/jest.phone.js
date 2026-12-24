// React Native's test setup has no Settings. The tests run on a phone in Turkish.
jest.mock(
  "react-native/src/private/specs_DEPRECATED/modules/NativeSettingsManager",
  () => ({
    __esModule: true,
    default: {
      getConstants: () => ({ settings: { AppleLanguages: ["tr-TR"] } }),
      setValues: () => {},
    },
  }),
);
