// Drives the iPhone trial screens against a running local server:
//   EXPO_PUBLIC_TRIAL=1 EXPO_PUBLIC_MODE=api VM_TRIAL_ORIGIN=... VM_TRIAL_CODE=... npm run test:trial
import React from "react";
import { Alert } from "react-native";
import {
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import Home from "./app/index";
import { receive } from "./link";
import { trialOrigin } from "./trial";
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
  randomUUID: () => require("node:crypto").randomUUID(),
}));
jest.mock("expo-apple-authentication", () => ({
  AppleAuthenticationButton: () => null,
}));
jest.mock("@react-native-google-signin/google-signin", () => ({
  GoogleSigninButton: () => null,
}));
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: async () => ({ granted: true }),
  addNotificationResponseReceivedListener: () => ({ remove() {} }),
  addPushTokenListener: () => ({ remove() {} }),
  getLastNotificationResponseAsync: async () => null,
  getDevicePushTokenAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(async () => "id"),
  dismissAllNotificationsAsync: jest.fn(async () => {}),
}));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
}));
// React Native's own fetch needs a device; Node's reaches the real server.
const http = require("node:http");
global.fetch = (url, opts = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      url,
      {
        method: opts.method,
        // Node leaves the length out of a DELETE; iOS sends it.
        headers: {
          ...opts.headers,
          ...(opts.body
            ? { "Content-Length": Buffer.byteLength(opts.body) }
            : {}),
        },
      },
      (res) => {
        let text = "";
        res.on("data", (part) => (text += part));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            ok: res.statusCode < 300,
            json: async () => JSON.parse(text),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(opts.body);
  });
const slow = { timeout: 10000 };
const tap = async (text) =>
  fireEvent.press((await screen.findAllByText(text, {}, slow))[0]);
const step = (name) =>
  fetch(process.env.VM_TRIAL_ORIGIN + "/trial/step", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ step: name, code: process.env.VM_TRIAL_CODE }),
  });

test("Only local addresses are accepted", () => {
  expect(trialOrigin(" 192.168.1.20 ")).toBe("http://192.168.1.20:8787");
  expect(trialOrigin("http://Mac-Studio.local:9000/")).toBe(
    "http://mac-studio.local:9000",
  );
  for (const bad of [
    "",
    "example.com",
    "https://192.168.1.2",
    "8.8.8.8",
    "172.32.0.1",
    "10.0.0.1@example.com",
    "10.0.0.1/x",
  ])
    expect(trialOrigin(bad)).toBeNull();
});
test("Pair, add a product, get a local notification, stay isolated", async () => {
  await step("reset");
  render(<Home />);
  fireEvent.changeText(
    await screen.findByLabelText("Mac adresi"),
    process.env.VM_TRIAL_ORIGIN,
  );
  fireEvent.changeText(screen.getByLabelText("Eşleştirme kodu"), "WRONG-CODE");
  await tap("Test hesabı A ile gir");
  await screen.findByText(/Eşleştirme kodu yanlış/, {}, slow);
  fireEvent.changeText(
    screen.getByLabelText("Eşleştirme kodu"),
    process.env.VM_TRIAL_CODE.toLowerCase(),
  );
  await tap("Test hesabı A ile gir");
  await tap("Envanter");
  fireEvent.changeText(screen.getByLabelText("Ürün"), "Örnek");
  await tap("Katalogda ara");
  await screen.findByText(/Demo Labs|kaydı/, {}, slow);
  await tap("Kullanıyorum");
  await screen.findByText("Hangi sürümü kullanıyorsun?", {}, slow);
  await tap("Sürümü bilmiyorum, yine de ekle");
  await screen.findByText("Sürümünü gir", {}, slow);
  // The product now counts as added; a second installation needs its own button.
  fireEvent.changeText(screen.getByLabelText("Ürün"), "Örnek");
  await tap("Katalogda ara");
  await screen.findByText("✓ Envanterinde", {}, slow);
  await screen.findByText("Başka kurulum ekle", {}, slow);
  expect(screen.queryByText("Kullanıyorum")).toBeNull();
  await tap("Üreticiyi takip et");
  await screen.findByText("✓ Üretici takip ediliyor", {}, slow);
  await tap("Sürümünü gir");
  await tap("Sürümüm listede yok, elle gireyim");
  fireEvent.changeText(await screen.findByLabelText("Sürüm"), "4.2.1");
  await tap("Kaydet");
  await screen.findByText(/Geçidi · 4\.2\.1/, {}, slow);
  await step("publish");
  await waitFor(
    () => expect(Notifications.scheduleNotificationAsync).toHaveBeenCalled(),
    slow,
  );
  const [{ content }] = Notifications.scheduleNotificationAsync.mock.calls[0];
  expect(content.data.alertId).toBeTruthy();
  expect(content.sound).toBe("ghost.wav");
  expect(JSON.stringify(content)).not.toMatch(/CVE|demo|4\.2/);
  expect(Notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
  await tap("Uyarılar");
  await tap("Yenile");
  await screen.findByText(/CVE-2099-1002/, {}, slow);
  await tap("Aç");
  await screen.findByText(/4\.2\.1 · Etkileniyor/, {}, slow);
  expect(screen.queryByText("Yeniden aç")).toBeNull();
  expect(screen.queryByText("1 saat ertele")).toBeNull();
  await tap("Etkilenmiyorum");
  await screen.findByText(/4\.2\.1 · Etkilenmiyorum/, {}, slow);
  expect(screen.queryByText("Planladım")).toBeNull();
  await tap("Yeniden aç");
  await tap("Giderdim");
  await screen.findByText(/4\.2\.1 · Giderildi/, {}, slow);
  await tap("Yeniden aç");
  await screen.findByText(/4\.2\.1 · Açık/, {}, slow);

  // The plan: version and environments, progress, then the new version.
  const say = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await tap("Planladım");
  await screen.findByText("4.2.1 ▾", {}, slow);
  fireEvent.changeText(screen.getByLabelText("Ortam sayısı"), "8");
  await tap("Plana ekle");
  await screen.findByText("0 / 8 ortamda giderildi", {}, slow);
  await tap("1 ortam daha giderildi");
  await screen.findByText("1 / 8 ortamda giderildi", {}, slow);
  await screen.findByText("%12", {}, slow);
  await tap("Hepsi giderildi");
  await tap("Sürümüm listede yok, elle gireyim");
  fireEvent.changeText(
    await screen.findByLabelText("Yeni sürüm", {}, slow),
    "4.2.2",
  );
  await tap("Planı tamamla");
  await waitFor(() => expect(say).toHaveBeenCalledTimes(1), slow);
  expect(say.mock.calls[0][0]).toBe("Bu sürüm de etkileniyor");
  // The list holds the real versions, newest first, and typing narrows it.
  await tap("Listeden seç");
  await tap("4.2.2 ▾");
  expect(
    screen.getAllByText(/^4\.2\.\d$/).map((n) => n.props.children),
  ).toEqual(["4.2.4", "4.2.0"]);
  fireEvent.changeText(screen.getByLabelText("Listede ara"), "4.2.9");
  await screen.findByText("“4.2.9” olarak gir");
  fireEvent.changeText(screen.getByLabelText("Listede ara"), "4.2.4");
  await tap("4.2.4");
  await screen.findByText("4.2.4 ▾");
  await tap("Planı tamamla");
  await waitFor(() => expect(say).toHaveBeenCalledTimes(2), slow);
  expect(say.mock.calls[1][0]).toBe("Plan tamamlandı");
  say.mockRestore();
  await tap("Tamamlananlar · 1");
  await screen.findByText(/4\.2\.1 → 4\.2\.4/, {}, slow);
  await tap("Envanter");
  await screen.findByText(/Geçidi · 4\.2\.4/, {}, slow);
  await screen.findByText("8 ortamda kullanılıyor", {}, slow);
  await tap("Akış");
  await tap(/Filtreler/);
  await tap("Takip ettiklerim");
  await tap("Ara");
  await screen.findByText("CVE-2099-1002", {}, slow);
  // Sorting and the exploitation filter answer at once; a card shows versions, no description.
  await tap("Sırala");
  await tap("CVE kodu, en yüksek");
  await screen.findByText("Sıralama: CVE kodu, en yüksek", {}, slow);
  await tap(/Filtreler/);
  await tap("İstismar ediliyor");
  await screen.findByText("Eşleşen kayıt yok.", {}, slow);
  await tap("Bilinen istismar yok");
  await screen.findAllByText(/^Etkilenen sürümler: /, {}, slow);
  await tap("Benim ürünlerim");
  await waitFor(
    () => expect(screen.queryByText("Takip ettiklerim")).toBeNull(),
    slow,
  );

  await tap("Hesap");
  await tap("Çıkış yap");
  await tap("Test hesabı B ile gir");
  await tap("Uyarılar");
  await screen.findByText("Uyarı yok", {}, slow);

  // Deleting an account asks for a fresh identity check and ends the session.
  await tap("Hesap");
  await screen.findByText("✓ Bildirimler açık", {}, slow);
  const ask = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await tap("Hesabımı sil");
  ask.mock.calls
    .at(-1)[2]
    .find((b) => b.style === "destructive")
    .onPress();
  await screen.findByText("Test hesabı A ile gir", {}, slow);
  expect(mockStore.has("vm-session")).toBe(false);
  expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  expect(ask.mock.calls[1][0]).toBe("Hesabın silindi");
});
test("A link from another app survives the sign-in and fills the form", async () => {
  receive(
    "vulnemobil://incele?v=1&urun=ornek%20bulut%20gecidi&surum=4.2.1&kaynak=anyany",
  );
  render(<Home />);
  await screen.findByText(/AnyAny'den geldi: ornek/, {}, slow);
  await tap("Test hesabı A ile gir");
  // No entry has exactly this name, so the person chooses.
  await tap(/^DEMO • Örnek Bulut Geçidi · /);
  await screen.findByText(/^4\.2\.1 sürümünü etkileyen açıklar · /, {}, slow);
  await tap("Takip et");
  await screen.findByText("✓ Takip ediliyor", {}, slow);
  await tap("Envanterime ekle");
  await screen.findByText("4.2.1 ▾", {}, slow);
  await tap("Envantere ekle");
  await screen.findByText(/Geçidi · 4\.2\.1/, {}, slow);
});
