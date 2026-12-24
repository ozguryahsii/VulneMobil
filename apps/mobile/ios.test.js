import { StyleSheet, View } from "react-native";
import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react-native";
import Storage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import Demo from "./DemoScreen";
import Guest from "./Guest";
import Legal from "./Legal";
import { Chase, Laptop } from "./scenes";
import Home from "./app/index";
import { redirectSystemPath } from "./app/+native-intent";
import { dismiss } from "./link";
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(async () => ({
    granted: false,
    canAskAgain: true,
  })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: false })),
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  deleteItemAsync: async () => {},
}));
jest.mock("expo-crypto", () => ({}));
jest.mock("expo-apple-authentication", () => ({
  AppleAuthenticationButton: () => null,
  AppleAuthenticationButtonType: {},
  AppleAuthenticationButtonStyle: {},
}));
jest.mock("@react-native-google-signin/google-signin", () => ({
  GoogleSigninButton: () => null,
}));
jest.mock("./push", () => ({ clear: jest.fn() }));
jest.mock("./Live", () => () => null);
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
}));
beforeEach(async () => {
  await Storage.clear();
  act(dismiss);
  jest.clearAllMocks();
});
function tap(text) {
  fireEvent.press(screen.getAllByText(text)[0]);
}
async function demo() {
  render(
    <View>
      <Demo user="A" exit={async () => {}} />
    </View>,
  );
  await screen.findByText("Şimdilik atla");
  tap("Şimdilik atla");
}
test("Inventory persists and a patch never upgrades the recorded version", async () => {
  await demo();
  const add = screen.getByText("Kullanıyorum");
  fireEvent.press(add);
  fireEvent.press(add);
  await waitFor(() =>
    expect(
      JSON.parse(Storage.__INTERNAL_MOCK_STORAGE__["vm-demo-A"]).units,
    ).toHaveLength(1),
  );
  screen.rerender(
    <View>
      <Demo key="relaunch" user="A" exit={async () => {}} />
    </View>,
  );
  await screen.findByText("Yeni CVE yayımla");
  tap("Yeni CVE yayımla");
  expect(screen.getByText(/Sürümünü doğrula/)).toBeTruthy();
  tap("Düzenle");
  fireEvent.changeText(screen.getByLabelText("Sürüm"), "4.2.1");
  tap(/İnternete açık · Bilmiyorum/);
  tap("Kaydet");
  expect(screen.getByText(/4.2.1.*Acil/)).toBeTruthy();
  tap(/Çözüm gelince bildir/);
  tap("Üretici yama yayımladı");
  tap("Üretici yama yayımladı");
  tap(/Uyarılar/);
  expect(screen.getAllByText(/Yama var/)).toHaveLength(1);
  tap("Kaydı aç");
  expect(screen.getByText(/4.2.1.*Acil/)).toBeTruthy();
});
test("Undo and denied notification permission keep in-app navigation usable", async () => {
  await demo();
  tap("Kullanıyorum");
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  tap("Geri al");
  tap("Yeni CVE yayımla");
  tap(/Uyarılar/);
  expect(screen.getByText("Uyarı yok")).toBeTruthy();
  tap("Envanter");
  tap(/Örnek Bulut Geçidi/);
  tap("Bildirimleri aç");
  await waitFor(() =>
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1),
  );
  tap("Hesap");
  tap("Türkçe / English");
  expect(screen.getByText("Sign out")).toBeTruthy();
});
test("English guest can read and search without account actions", async () => {
  const login = jest.fn();
  render(
    <Guest
      mock
      en
      login={login}
      client={() => {
        throw Error("Unexpected network");
      }}
    />,
  );
  await screen.findByText("Session exposure");
  fireEvent.changeText(screen.getByLabelText("Search CVE or product"), "1001");
  tap("Search");
  await waitFor(() =>
    expect(screen.queryByText("Session exposure")).toBeNull(),
  );
  tap("Details");
  expect(screen.getByText("Service disruption")).toBeTruthy();
  expect(login).not.toHaveBeenCalled();
  tap("Sign in to personalize");
  expect(login).toHaveBeenCalledTimes(1);
});
test("Privacy and terms open in both languages", () => {
  const back = jest.fn();
  render(<Legal en={false} back={back} />);
  expect(screen.getByText("Silme ve hakların")).toBeTruthy();
  tap("○ Kullanım koşulları");
  expect(screen.getByText("Sonuçların sınırı")).toBeTruthy();
  screen.rerender(<Legal en back={back} />);
  expect(screen.getByText("Limits of the results")).toBeTruthy();
  tap("‹ Back");
  expect(back).toHaveBeenCalled();
});
// iOS reads only whole points in a text origin: "48.7px" became 7 and moved the feet off
// the screen as soon as they turned.
test("Every part turns around a point iOS can read", () => {
  render(
    <>
      <Chase />
      <Laptop size={190} />
    </>,
  );
  const layout = { nativeEvent: { layout: { width: 366.3, height: 330.4 } } };
  for (const view of screen.UNSAFE_getAllByType(View))
    if (view.props.onLayout) fireEvent(view, "layout", layout);
  const origins = screen
    .UNSAFE_getAllByType(View)
    .map((view) => StyleSheet.flatten(view.props.style)?.transformOrigin)
    .filter(Boolean);
  expect(origins.filter((o) => o.includes("px"))).toHaveLength(6);
  for (const origin of origins) expect(origin).toMatch(/^\d+(px|%) \d+(px|%)$/);
});

const arrive = (query) =>
  act(() => {
    expect(redirectSystemPath({ path: "vulnemobil://incele?" + query })).toBe(
      "/",
    );
  });
test("A link waits for the sign-in and fills the inventory form, never by itself", async () => {
  // Cold start: the address comes before the first screen.
  arrive("v=1&urun=nginx&surum=1.18.0&dagitim=ubuntu&kaynak=anyany");
  render(<Home />);
  await screen.findByText("AnyAny'den geldi: nginx 1.18.0");
  tap("Misafir olarak göz at");
  await screen.findByText("1.18.0 sürümünü etkileyen açıklar · 3");
  screen.getByText(/Sürüm, sunucunun kendi bildirdiği bilgidir\./);
  screen.getByText("Bildirilen dağıtım: ubuntu");
  const codes = () =>
    screen.getAllByText(/^CVE-2099-20/).map((n) => n.props.children);
  expect(codes()).toEqual(["CVE-2099-2001", "CVE-2099-2002", "CVE-2099-2004"]);
  expect(screen.getAllByText("Bilinen istismar var")).toHaveLength(1);
  tap("Ayrıntılar");
  screen.getByText(/1\.18\.10 sürümüne güncelle/);
  tap("‹ nginx");
  // A guest signs in first and returns to the same product.
  tap("Envanterime ekle");
  await screen.findByText("AnyAny'den geldi: nginx 1.18.0");
  tap("Demo hesabıyla dene");
  await screen.findByText("1.18.0 sürümünü etkileyen açıklar · 3");
  const saved = () =>
    JSON.parse(Storage.__INTERNAL_MOCK_STORAGE__["vm-demo-A"]);
  expect(saved().units).toBeUndefined();
  tap("Takip et");
  await waitFor(() => expect(saved().follows).toEqual(["demo-nginx"]));
  expect(saved().units).toEqual([]);
  tap("Envanterime ekle");
  await screen.findByText("1.18.0 ▾");
  screen.getByText("Platform: ubuntu");
  expect(saved().units).toEqual([]);
  tap("Envantere ekle");
  await screen.findByText("1.18.0 · ubuntu");
  await waitFor(() => expect(saved().units).toHaveLength(1));
  expect(saved().units[0]).toMatchObject({
    product: { id: "demo-nginx", name: "nginx" },
    version: "1.18.0",
  });
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  // Warm start, without a version. Closing leads back to the same page.
  arrive("urun=wordpress");
  await screen.findByText("Sürüm bilinmediği için hepsi listelendi");
  screen.getByText("Bağlantıdan geldi: ");
  screen.getByText("wordpress (sürüm bilinmiyor)");
  tap("‹ Kapat");
  screen.getByText("1.18.0 · ubuntu");
});
test("Unknown, unreadable and other links", async () => {
  render(<Home />);
  await screen.findByText("Misafir olarak göz at");
  arrive("urun=%3Cscript%3Ealert(1)%3C%2Fscript%3E");
  screen.getByText("Bağlantı okunamadı");
  expect(screen.queryByText(/script|alert/)).toBeNull();
  arrive("v=2&urun=nginx");
  screen.getByText("Güncelleme gerekiyor");
  tap("‹ Kapat");
  tap("Misafir olarak göz at");
  arrive("urun=bilinmeyen-sunucu&surum=1.0");
  await screen.findByText("Bu ürün katalogda yok");
  const field = screen.getByLabelText("Katalogda ara");
  expect(field.props.value).toBe("bilinmeyen-sunucu");
  fireEvent.changeText(field, "openssh");
  tap("Ara");
  await screen.findByText("Bunlardan biri mi?");
  fireEvent.press(screen.getByText("OpenSSH · OpenBSD · 2 kayıt"));
  await screen.findByText(/^1\.0 sürümünü etkileyen açıklar · 1$/);
  // Choosing again is up to the person, also when only one entry fits.
  tap("Başka ürün seç");
  await screen.findByLabelText("Katalogda ara");
  tap("‹ Kapat");
  act(() => {
    expect(redirectSystemPath({ path: "vulnemobil://baska" })).toBe("/");
  });
  await screen.findByText("Genel akış");
});
