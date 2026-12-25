// The App Store version: no trial flag, so no test accounts, sample data or address of a Mac.
import React from "react";
import { render, screen } from "@testing-library/react-native";
import Home from "./app/index";
import config from "./app.config";
jest.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  deleteItemAsync: async () => {},
}));
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);
jest.mock("expo-crypto", () => ({}));
jest.mock("expo-web-browser", () => ({}));
jest.mock("expo-apple-authentication", () => {
  const { Pressable } = require("react-native");
  return {
    AppleAuthenticationButton: () =>
      require("react").createElement(Pressable, { testID: "apple" }),
    AppleAuthenticationButtonType: {},
    AppleAuthenticationButtonStyle: {},
  };
});
jest.mock("@react-native-google-signin/google-signin", () => ({}));
jest.mock("./push", () => ({ clear: jest.fn() }));
jest.mock("./Live", () => () => null);
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
}));
test("The entry screen offers Apple and guest only", async () => {
  render(<Home />);
  await screen.findByTestId("apple");
  screen.getByText("Misafir olarak göz at");
  expect(screen.queryByText(/Test hesabı|Eşleştirme|Demo|Mac/)).toBeNull();
  expect(screen.queryByTestId("google")).toBeNull();
});
test("The build asks for nothing that a reviewer would question", () => {
  const { ios, plugins } = config;
  expect(ios.bundleIdentifier).toBe("com.vulnemobil.app");
  expect(ios.infoPlist.NSLocalNetworkUsageDescription).toBeUndefined();
  expect(ios.infoPlist.NSAppTransportSecurity).toEqual({
    NSAllowsArbitraryLoads: false,
  });
  expect(ios.infoPlist.ITSAppUsesNonExemptEncryption).toBe(false);
  expect(plugins).toContainEqual([
    "expo-secure-store",
    { faceIDPermission: false },
  ]);
});
