// A trial build that was given its own HTTPS server. Apple and the server are simulated.
import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react-native";
import * as Apple from "expo-apple-authentication";
import Home from "./app/index";
import { receive } from "./link";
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
test("A link asks the public addresses only, without the session", async () => {
  const asked = [];
  const cve = (id) => ({
    ...require("../../contracts/fixtures/cve.json"),
    cveId: id,
  });
  const product = { id: "f5:nginx", name: "NGINX", vendorId: "f5" };
  global.fetch = async (url, opts) => {
    asked.push([url.replace("https://vm.example/v1/public/", ""), opts]);
    const body = url.includes("cpe=")
      ? { items: [product, { ...product, id: "f5:plus", name: "NGINX Plus" }] }
      : url.includes("cursor=")
        ? { items: [{ cve: cve("CVE-2"), impact: "possible" }] }
        : {
            items: [{ cve: cve("CVE-1"), impact: "affected" }],
            nextCursor: "n/1",
          };
    return {
      status: 200,
      ok: true,
      json: async () => ({ affected: 1, possible: 1, ...body }),
    };
  };
  mockStore.set("vm-session", JSON.stringify({ accessToken: "secret" }));
  receive("vulnemobil://incele?urun=openresty&surum=1.18.0&kaynak=anyany");
  const Guest = require("./Guest").default;
  const { Api } = require("./api");
  const session = async () => ({ accessToken: "secret" });
  render(
    <Guest
      en={false}
      login={() => {}}
      client={() => new Api("https://vm.example", session, async () => {})}
    />,
  );
  fireEvent.press(await screen.findByText("NGINX Plus"));
  await screen.findByText("CVE-1");
  fireEvent.press(screen.getByText("Daha fazla"));
  await screen.findByText("CVE-2");
  screen.getByText("Etkileyip etkilemediği belli değil · 1");
  const paths = asked.filter(([path]) => path.startsWith("products"));
  expect(paths.map(([path]) => path)).toEqual([
    "products?cpe=cpe%3A2.3%3Aa%3Af5%3Anginx",
    "products/f5%3Aplus/vulnerabilities?version=1.18.0",
    "products/f5%3Aplus/vulnerabilities?version=1.18.0&cursor=n%2F1",
  ]);
  for (const [, opts] of paths)
    expect(opts.headers.Authorization).toBeUndefined();
  // A failed request is not an empty list.
  global.fetch = async () => {
    throw Error("offline");
  };
  act(() => void receive("vulnemobil://incele?urun=nginx&surum=1.0"));
  await screen.findByText(/^Sunucuya ulaşılamıyor: vm\.example/);
  expect(screen.queryByText("Bu ürün katalogda yok")).toBeNull();
  // A server from before this feature answers, so the connection is not to blame.
  global.fetch = async () => ({
    status: 404,
    ok: false,
    json: async () => ({ code: "not_found" }),
  });
  fireEvent.press(screen.getByText("Yeniden dene"));
  await screen.findByText(/^Sunucu bu özelliği henüz desteklemiyor/);
  expect(screen.queryByText(/ulaşılamıyor/)).toBeNull();
});
test("An app without a server address says so", async () => {
  const { receive } = require("./link");
  receive("vulnemobil://incele?urun=microsoft-iis&surum=10.0&kaynak=anyany");
  const Guest = require("./Guest").default;
  const { Api } = require("./api");
  render(
    <Guest
      en={false}
      login={() => {}}
      client={() =>
        new Api(
          "",
          async () => null,
          async () => {},
        )
      }
    />,
  );
  await screen.findByText(/^Sunucu adresi ayarlanmamış/);
  screen.getByText("Microsoft IIS 10.0");
});
