// Trial sign-in with real providers. Their pages and servers are simulated here.
import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react-native";
import { createHash } from "node:crypto";
import * as Apple from "expo-apple-authentication";
import * as Browser from "expo-web-browser";
import Home from "./app/index";
import { googleIdentity } from "./google";
const mockStore = new Map();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (k) => mockStore.get(k) ?? null,
  setItemAsync: async (k, v) => void mockStore.set(k, v),
  deleteItemAsync: async (k) => void mockStore.delete(k),
}));
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);
jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  CryptoEncoding: { BASE64: "base64" },
  getRandomBytes: (n) => new Uint8Array(require("node:crypto").randomBytes(n)),
  digestStringAsync: async (_, text) =>
    require("node:crypto").createHash("sha256").update(text).digest("base64"),
}));
jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn() }));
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
jest.mock("@react-native-google-signin/google-signin", () => {
  const { Pressable } = require("react-native");
  const GoogleSigninButton = ({ onPress }) =>
    require("react").createElement(Pressable, { onPress, testID: "google" });
  GoogleSigninButton.Size = {};
  return { GoogleSigninButton };
});
jest.mock("./push", () => ({ clear: jest.fn(async () => {}) }));
jest.mock("./Live", () => {
  const { Text } = require("react-native");
  return () => require("react").createElement(Text, null, "SIGNED IN");
});
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
}));
const redirect = "com.googleusercontent.apps.1234-ci:/oauth2redirect";
const answer = (status, body) => ({
  status,
  ok: status < 300,
  json: async () => body,
});
let requests;
beforeEach(() => {
  mockStore.clear();
  jest.clearAllMocks();
  requests = [];
  global.fetch = async (url, options = {}) => {
    requests.push({ url, body: options.body });
    if (url.endsWith("/healthz")) return answer(200, {});
    if (url.endsWith("/auth/challenge")) return answer(200, { nonce: "N+1" });
    if (url.startsWith("https://oauth2.googleapis.com/"))
      return answer(200, { id_token: "google-proof" });
    if (/\/v1\/auth\/(apple|google)$/.test(url))
      return answer(200, { accessToken: "a", refreshToken: "r" });
    throw Error("unexpected " + url);
  };
});
const approve = (change = (url) => url) =>
  Browser.openAuthSessionAsync.mockImplementation(async (url) => ({
    type: "success",
    url: change(
      redirect +
        "?state=" +
        new URL(url).searchParams.get("state") +
        "&code=4%2Fcode&scope=openid",
    ),
  }));
async function entry() {
  render(<Home />);
  fireEvent.changeText(
    await screen.findByLabelText("Mac adresi"),
    "192.168.1.20",
  );
}
test("Google gets the challenge as nonce and a matching one-time code", async () => {
  approve();
  expect(await googleIdentity("N+1")).toBe("google-proof");
  const [url, back] = Browser.openAuthSessionAsync.mock.calls[0];
  const asked = new URL(url).searchParams;
  expect(back).toBe(redirect);
  expect(asked.get("nonce")).toBe("N+1");
  expect(asked.get("redirect_uri")).toBe(redirect);
  const sent = new URLSearchParams(requests[0].body);
  expect(sent.get("code")).toBe("4/code");
  expect(sent.has("client_secret")).toBe(false);
  expect(asked.get("code_challenge")).toBe(
    createHash("sha256").update(sent.get("code_verifier")).digest("base64url"),
  );
});
test("A foreign or canceled Google answer never reaches the token exchange", async () => {
  approve((url) => url.replace("state=", "state=x"));
  await expect(googleIdentity("n")).rejects.toThrow("state");
  Browser.openAuthSessionAsync.mockResolvedValue({ type: "cancel" });
  expect(await googleIdentity("n")).toBeNull();
  expect(requests).toHaveLength(0);
});
test.each(["apple", "google"])(
  "%s signs in to the trial server without a test account",
  async (provider) => {
    approve();
    Apple.signInAsync.mockResolvedValue({ identityToken: "apple-proof" });
    await entry();
    fireEvent.press(screen.getByTestId(provider));
    await screen.findByText("SIGNED IN");
    const last = requests.at(-1);
    expect(last.url).toBe("http://192.168.1.20:8787/v1/auth/" + provider);
    expect(JSON.parse(last.body)).toEqual({
      idToken: provider + "-proof",
      nonce: "N+1",
    });
    expect(JSON.parse(mockStore.get("vm-trial")).account).toBeUndefined();
    if (provider === "apple")
      expect(Apple.signInAsync).toHaveBeenCalledWith({ nonce: "N+1" });
  },
);
test("Closing the Apple sheet is not an error", async () => {
  Apple.signInAsync.mockRejectedValue(
    Object.assign(Error("canceled"), { code: "ERR_REQUEST_CANCELED" }),
  );
  await entry();
  fireEvent.press(screen.getByTestId("apple"));
  await waitFor(() => expect(Apple.signInAsync).toHaveBeenCalled());
  await screen.findByText("Test hesabı A ile gir");
  expect(screen.queryByText(/tamamlanamadı|ulaşılamadı/)).toBeNull();
  expect(mockStore.has("vm-session")).toBe(false);
});
