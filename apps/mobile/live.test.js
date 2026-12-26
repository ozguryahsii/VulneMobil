// The signed-in screens of the store version against a simulated server.
import React from "react";
import { Alert, AppState, ScrollView, Settings } from "react-native";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react-native";
import * as Apple from "expo-apple-authentication";
import Home from "./app/index";
import cve from "../../contracts/fixtures/cve.json";
const mockStore = new Map();
let mockTapped, mockToken;
const granted = { granted: true, status: "granted" };
let mockPermission = granted;
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (k) => mockStore.get(k) ?? null,
  setItemAsync: async (k, v) => void mockStore.set(k, v),
  deleteItemAsync: async (k) => void mockStore.delete(k),
}));
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);
jest.mock("expo-crypto", () => ({
  randomUUID: () => require("node:crypto").randomUUID(),
}));
jest.mock("expo-web-browser", () => ({}));
jest.mock("expo-apple-authentication", () => {
  const { Pressable } = require("react-native");
  return {
    AppleAuthenticationButton: ({ onPress }) =>
      require("react").createElement(Pressable, { onPress, testID: "apple" }),
    AppleAuthenticationButtonType: {},
    AppleAuthenticationButtonStyle: {},
    signInAsync: jest.fn(async () => ({ identityToken: "proof" })),
  };
});
jest.mock("@react-native-google-signin/google-signin", () => ({}));
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: async () => mockPermission,
  requestPermissionsAsync: jest.fn(async () => mockPermission),
  addNotificationResponseReceivedListener: (tapped) => {
    mockTapped = tapped;
    return { remove() {} };
  },
  addPushTokenListener: (listen) => {
    mockToken = listen;
    return {
      remove() {
        mockToken = undefined;
      },
    };
  },
  getLastNotificationResponseAsync: async () => null,
  clearLastNotificationResponseAsync: async () => {},
  // iOS also reports the token to the listener, every time somebody asks for it.
  getDevicePushTokenAsync: async () => {
    const token = { data: "ab".repeat(32) };
    setTimeout(() => mockToken?.(token));
    return token;
  },
  dismissAllNotificationsAsync: async () => {},
  scheduleNotificationAsync: jest.fn(async () => "id"),
}));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
}));
const at = "2026-01-01T00:00:00Z";
const unit = {
  id: "u1",
  revision: 1,
  productId: "p1",
  productName: "Kernel",
  version: "6.1.20",
  platform: null,
  internet: null,
  critical: null,
  muted: false,
  environments: null,
};
const record = (cveId) => ({
  ...cve,
  cveId,
  title: "About " + cveId,
  matches: [
    {
      inventoryId: "u1",
      impact: "affected",
      missing: [],
      reasons: [],
      priority: "high",
      ruleVersion: "1",
      status: "open",
    },
  ],
});
const alertOf = (n) => ({
  id: "a" + n,
  cveId: "CVE-2026-" + (1000 + n),
  event: "high",
  reason: "Reason " + n,
  createdAt: at,
  read: false,
  snoozeUntil: null,
  revision: 1,
});
let asked, headers, sent, alerts, down;
beforeEach(() => {
  mockStore.clear();
  mockStore.set(
    "vm-session",
    JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt: at }),
  );
  asked = [];
  headers = {};
  sent = {};
  alerts = [alertOf(1)];
  down = false;
  global.fetch = async (url, options = {}) => {
    const path = url.split("/v1/")[1];
    asked.push(options.method + " " + path);
    headers[path] = options.headers;
    if (options.body) sent[path] = options.body;
    if (down) throw TypeError("Network request failed");
    if (options.method === "DELETE" && path === "me")
      return { status: 204, ok: true };
    const [name, query] = path.split("?");
    const ask = new URLSearchParams(query);
    const page = (items, nextCursor = null) => ({
      items,
      nextCursor,
      asOf: at,
    });
    let body = page([]);
    if (name === "me")
      body = { id: "m", provider: "apple", language: "en", revision: 1 };
    else if (name === "preferences")
      body = {
        mode: "important",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        quietStart: null,
        quietEnd: null,
        bypass: false,
        revision: 1,
        solutions: true,
        generalMinCvss: null,
        verifyCritical: true,
        activeExploitation: false,
      };
    else if (name === "inventory") body = page([unit]);
    else if (name === "cves") body = page([record("CVE-2026-1000")]);
    else if (name.startsWith("cves/")) body = record(name.slice(5));
    else if (name === "alerts") {
      const from = Number(ask.get("cursor") ?? 0);
      const upto = from + Number(ask.get("limit") ?? 30);
      body = page(
        alerts.slice(from, upto),
        upto < alerts.length ? String(upto) : null,
      );
    } else if (name.startsWith("alerts/"))
      body = alerts.find((a) => a.id === name.slice(7));
    else if (name === "findings") {
      // An account with the Linux kernel has thousands of these.
      const id = ask.get("cveId");
      const next = Number(ask.get("cursor") ?? 0) + 1;
      body = id
        ? page([
            {
              id: "f-" + id,
              cveId: id,
              inventoryId: "u1",
              status: "open",
              reason: "",
              until: null,
              revision: 1,
            },
          ])
        : page([], next < 200 ? String(next) : null);
    } else if (name === "auth/challenge") body = { nonce: "n" };
    else if (name === "auth/apple")
      body = { accessToken: "a", refreshToken: "r", expiresAt: at };
    else if (name === "auth/reauth") body = { reauthToken: "sure" };
    return { status: 200, ok: true, json: async () => body };
  };
});
const tap = async (text) =>
  fireEvent.press((await screen.findAllByText(text))[0]);

test("A large inventory costs one request for decisions, on the record itself", async () => {
  render(<Home />);
  await screen.findByText("About CVE-2026-1000");
  expect(asked.filter((a) => a.includes("findings"))).toEqual([]);
  await tap("Details");
  await screen.findByText("Planned");
  expect(asked.filter((a) => a.includes("findings"))).toHaveLength(1);
  // An answer is saved and the record still shows its decisions.
  await tap("Resolved");
  await waitFor(() =>
    expect(asked).toContain("PATCH findings/f-CVE-2026-1000"),
  );
  await screen.findByText("Planned");
});
test("Going back to a list finds it where it was left", async () => {
  render(<Home />);
  await screen.findByText("About CVE-2026-1000");
  const page = () => screen.UNSAFE_getByType(ScrollView);
  const moved = () => {
    const to = jest.spyOn(page().instance, "scrollTo");
    fireEvent(page(), "contentSizeChange", 300, 4000);
    return to.mock.calls.map(([target]) => target.y);
  };
  fireEvent.scroll(page(), { nativeEvent: { contentOffset: { y: 900 } } });
  await tap("Details");
  await screen.findByText("Planned");
  expect(page().props.contentOffset.y).toBe(0);
  fireEvent.scroll(page(), { nativeEvent: { contentOffset: { y: 50 } } });
  fireEvent.press(screen.getByText("‹ Feed"));
  expect(page().props.contentOffset.y).toBe(900);
  expect(moved()).toEqual([900]);
  // Another tab starts at its top.
  await tap("Alerts");
  expect(page().props.contentOffset.y).toBe(0);
});
test("The first screen follows the language of the phone", async () => {
  mockStore.clear();
  const phone = jest.spyOn(Settings, "get");
  for (const [languages, text] of [
    [["tr-TR", "en-TR"], "Misafir olarak göz at"],
    [["en-US", "tr-TR"], "Browse as guest"],
    [["de-DE"], "Browse as guest"],
    [["de-DE", "tr-DE"], "Misafir olarak göz at"],
  ]) {
    phone.mockReturnValue(languages);
    const { unmount } = render(<Home />);
    await screen.findByText(text);
    unmount();
  }
  phone.mockRestore();
});
test("The app says why and lets iOS ask for notifications once", async () => {
  const { requestPermissionsAsync: ask } = require("expo-notifications");
  const say = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockPermission = { granted: false, canAskAgain: true };
  const { unmount } = render(<Home />);
  await waitFor(() => expect(say).toHaveBeenCalledTimes(1));
  expect(ask).not.toHaveBeenCalled();
  const [title, , buttons] = say.mock.calls[0];
  expect(title).toBe("Hear about new vulnerabilities");
  expect(buttons).toHaveLength(1);
  ask.mockImplementationOnce(async () => (mockPermission = granted));
  await act(async () => buttons[0].onPress());
  expect(ask).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(asked.some((a) => a.startsWith("PUT devices/"))).toBe(true),
  );
  await tap("Account");
  await screen.findByText("✓ Notifications are on");
  unmount();
  // Whoever has answered, also with no, is not asked again.
  mockPermission = { granted: false, canAskAgain: false };
  render(<Home />);
  await tap("Account");
  await screen.findByText("Enable notifications");
  expect(say).toHaveBeenCalledTimes(1);
  mockPermission = granted;
  say.mockRestore();
});
test("Old alerts wait behind a button", async () => {
  alerts = Array.from({ length: 250 }, (_, i) => alertOf(i + 1));
  render(<Home />);
  await tap("Alerts");
  await screen.findByText("Reason 1");
  expect(asked.filter((a) => a.startsWith("GET alerts"))).toHaveLength(1);
  expect(screen.queryByText("Reason 101")).toBeNull();
  await tap("Load more");
  await screen.findByText("Reason 101");
  screen.getByText("Reason 1");
});
test("A tapped notification opens the alerts with the new one, also over a record", async () => {
  render(<Home />);
  await screen.findByText("About CVE-2026-1000");
  await tap("Details");
  await screen.findByText("‹ Feed");
  alerts = [alertOf(2), alertOf(1)];
  // A remote notification of an older server or a summary may carry nothing at all.
  await act(async () =>
    mockTapped({ notification: { request: { content: { data: null } } } }),
  );
  await screen.findByText("Reason 2");
  screen.getByText("Reason 1");
  expect(screen.queryByText("‹ Feed")).toBeNull();
  expect(asked.filter((a) => a.startsWith("GET alerts/"))).toHaveLength(0);
});
test("The sample of a notification sound opens nothing", async () => {
  render(<Home />);
  await screen.findByText("About CVE-2026-1000");
  await act(async () =>
    mockTapped({
      notification: { request: { content: { data: { sample: true } } } },
    }),
  );
  expect(screen.queryByText("Reason 1")).toBeNull();
});
test("Coming back to the app brings new alerts, and stays quiet offline", async () => {
  const change = jest.spyOn(AppState, "addEventListener");
  const say = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  render(<Home />);
  await tap("Alerts");
  await screen.findByText("Reason 1");
  const wake = async () =>
    act(async () => {
      for (const [, listen] of change.mock.calls) {
        listen("background");
        listen("active");
      }
    });
  alerts = [alertOf(2), alertOf(1)];
  await wake();
  await screen.findByText("Reason 2");
  down = true;
  await wake();
  screen.getByText("Reason 2");
  expect(say).not.toHaveBeenCalled();
  say.mockRestore();
});
test("The language of the first screen goes along with the sign-in", async () => {
  mockStore.clear();
  render(<Home />);
  await screen.findByText("Misafir olarak göz at");
  await tap("Türkçe / English");
  fireEvent.press(await screen.findByTestId("apple"));
  await waitFor(() => expect(asked).toContain("POST auth/apple"));
  expect(headers["auth/apple"]["Accept-Language"]).toBe("en");
  expect(await screen.findAllByText("Feed")).not.toHaveLength(0);
});
test("A notification sound is heard and saved with one tap", async () => {
  const N = require("expo-notifications");
  const [[{ handleNotification }]] = N.setNotificationHandler.mock.calls;
  render(<Home />);
  await tap("Account");
  await screen.findByText("✓ Ghost");
  await screen.findByText(/Tap one to hear it/);
  await tap("○ Door");
  await waitFor(() => expect(asked).toContain("PATCH preferences"));
  expect(JSON.parse(sent.preferences).sound).toBe("door");
  const [{ content }] = N.scheduleNotificationAsync.mock.calls[0];
  expect(content.sound).toBe("door.wav");
  // The open app plays samples only; real alerts stay quiet there.
  const shown = (data) =>
    handleNotification({ request: { content: { data } } });
  expect((await shown(content.data)).shouldPlaySound).toBe(true);
  expect((await shown({ alertId: "a1" })).shouldPlaySound).toBe(false);
});
test("A failed sign-in is explained", async () => {
  mockStore.clear();
  const say = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  render(<Home />);
  await tap("Türkçe / English");
  down = true;
  fireEvent.press(await screen.findByTestId("apple"));
  await waitFor(() => expect(say).toHaveBeenCalled());
  expect(say.mock.calls[0][0]).toBe("Sign-in did not finish");
  expect(say.mock.calls[0][1]).toMatch(/^The server cannot be reached/);
  // Apple's own failure is not blamed on the server.
  down = false;
  say.mockClear();
  require("expo-apple-authentication").signInAsync.mockRejectedValueOnce(
    Error("The authorization attempt failed for an unknown reason"),
  );
  fireEvent.press(await screen.findByTestId("apple"));
  await waitFor(() => expect(say).toHaveBeenCalled());
  expect(say.mock.calls[0][1]).toBe(
    "The account could not be confirmed. Try again.",
  );
  say.mockRestore();
});
test("The phone is registered once, and again only with a new token", async () => {
  render(<Home />);
  await screen.findByText("About CVE-2026-1000");
  const puts = () => asked.filter((a) => a.startsWith("PUT devices/"));
  await waitFor(() => expect(puts()).not.toHaveLength(0));
  await act(() => new Promise((done) => setTimeout(done, 200)));
  expect(puts()).toHaveLength(1);
  await act(async () => mockToken({ data: "cd".repeat(32) }));
  await waitFor(() => expect(puts()).toHaveLength(2));
  expect(sent[puts()[1].slice(4)]).toContain("cdcd");
});
test("Deleting the account says how it ended", async () => {
  const say = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  render(<Home />);
  await tap("Account");
  const confirm = async () => {
    say.mockClear();
    await tap("Delete my account");
    const [, text, buttons] = say.mock.calls[0];
    expect(text).toMatch(/Continuing there deletes your account/);
    say.mockClear();
    await act(async () => buttons[1].onPress());
    await waitFor(() => expect(say).toHaveBeenCalledTimes(1));
    return say.mock.calls[0][0];
  };
  Apple.signInAsync.mockRejectedValueOnce(
    Object.assign(Error("canceled"), { code: "ERR_REQUEST_CANCELED" }),
  );
  expect(await confirm()).toBe("Your account was not deleted");
  expect(asked).not.toContain("DELETE me");
  expect(mockStore.has("vm-session")).toBe(true);
  expect(await confirm()).toBe("Your account is deleted");
  expect(JSON.parse(sent.me)).toEqual({ reauthToken: "sure" });
  expect(mockStore.has("vm-session")).toBe(false);
  await screen.findByTestId("apple");
  say.mockRestore();
});
