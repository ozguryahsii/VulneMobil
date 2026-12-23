import { StyleSheet, View } from "react-native";
import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react-native";
import Storage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import Demo from "./DemoScreen";
import Guest from "./Guest";
import Legal from "./Legal";
import { Chase, Laptop } from "./scenes";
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
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: require("react-native").View,
}));
beforeEach(async () => {
  await Storage.clear();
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
