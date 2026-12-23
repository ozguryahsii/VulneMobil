// A trial build that was given its own HTTPS server. Apple and the server are simulated.
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react-native";
import * as Apple from "expo-apple-authentication";
import Home from "./app/index";
const mockStore = new Map();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (k) => mockStore.get(k) ?? null,
  setItemAsync: async (k, v) => void mockStore.set(k, v),
  deleteItemAsync: async (k) => void mockStore.delete(k),
}));
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);
jest.mock("expo-crypto", () => ({}));
jest.mock("expo-web-browser", () => ({}));
jest.mock("expo-apple-authentication", () => {
  const { Pressable } = require("react-native");
  return {
    AppleAuthenticationButton: ({ onPress }) =>
      require("react").createElement(Pressable, { onPress, testID: "apple" }),
    AppleAuthenticationButtonType: {},
    AppleAuthenticationButtonStyle: {},
    signInAsync: jest.fn(),
  };
});
jest.mock("@react-native-google-signin/google-signin", () => ({}));
jest.mock("./push", () => ({ clear: jest.fn(async () => {}) }));
jest.mock("./Live", () => {
  const { Text } = require("react-native");
  return () => require("react").createElement(Text, null, "SIGNED IN");
});
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
}));
let urls;
beforeEach(() => {
  mockStore.clear();
  urls = [];
  global.fetch = async (url) => {
    urls.push(url);
    const body = url.endsWith("/auth/challenge")
      ? { nonce: "n" }
      : url.endsWith("/auth/apple")
        ? { accessToken: "a", refreshToken: "r" }
        : { items: [], nextCursor: null, asOf: "2026-01-01T00:00:00Z" };
    return { status: 200, ok: true, json: async () => body };
  };
});
test("Apple sign-in goes straight to the server, with no address or test account", async () => {
  Apple.signInAsync.mockResolvedValue({ identityToken: "proof" });
  render(<Home />);
  fireEvent.press(await screen.findByTestId("apple"));
  await screen.findByText("SIGNED IN");
  expect(urls).toEqual([
    "https://vm.example/v1/auth/challenge",
    "https://vm.example/v1/auth/apple",
  ]);
});
test("The entry screen asks for nothing about a Mac, and a guest reads the server", async () => {
  render(<Home />);
  const guest = await screen.findByText("Misafir olarak göz at");
  expect(screen.queryByLabelText("Mac adresi")).toBeNull();
  expect(screen.queryByText(/Test hesabı|Eşleştirme|Demo/)).toBeNull();
  expect(screen.queryByTestId("google")).toBeNull();
  fireEvent.press(guest);
  await screen.findByText("Kişiselleştirmek için giriş yap");
  expect(urls[0]).toMatch(/^https:\/\/vm\.example\/v1\/public\//);
});
test("A session from the Mac's server is dropped, a later one is kept", async () => {
  mockStore.set("vm-trial", JSON.stringify({ origin: "http://10.0.0.2:8787" }));
  mockStore.set("vm-session", JSON.stringify({ accessToken: "old" }));
  const view = render(<Home />);
  await screen.findByTestId("apple");
  expect(mockStore.size).toBe(0);
  expect(urls).toHaveLength(0);
  view.unmount();
  mockStore.set("vm-session", JSON.stringify({ accessToken: "new" }));
  render(<Home />);
  await screen.findByText("SIGNED IN");
});
