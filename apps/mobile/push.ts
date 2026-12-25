import * as Crypto from "expo-crypto";
import * as N from "expo-notifications";
import * as Store from "expo-secure-store";
import { AppState } from "react-native";
import { Api } from "./api";
import type { components } from "./generated";
import type { Sound } from "./sounds";
const name = "vm-device-id";
const trial = process.env.EXPO_PUBLIC_TRIAL === "1";
// Without a handler iOS shows nothing while the app is open.
N.setNotificationHandler({
  handleNotification: async (n) => ({
    shouldShowBanner: true,
    shouldShowList: !n.request.content.data.sample,
    // Trial builds only notify while open, so the sound would never be heard.
    shouldPlaySound: trial || !!n.request.content.data.sample,
    shouldSetBadge: false,
  }),
});
/** "ask": iOS can still show its question. "settings": only the Settings app helps. */
export async function permission(): Promise<"on" | "ask" | "settings"> {
  const { granted, canAskAgain } = await N.getPermissionsAsync();
  return granted ? "on" : canAskAgain ? "ask" : "settings";
}
/** iOS has not asked yet, so the app says why and lets it ask. */
export const unasked = async () => (await permission()) === "ask";
/** Shows a sample notification, so the person hears exactly what iOS will play. */
export const hear = (sound: Sound, name: string) =>
  N.scheduleNotificationAsync({
    content: {
      title: "VulneMobil",
      body: name,
      data: { sample: true },
      sound: sound + ".wav",
    },
    trigger: null,
  });
/** Alerts of the account that signs out must not stay on the lock screen. */
export const clear = () => N.dismissAllNotificationsAsync();
/** The token that the server was last told. iOS reports it on every request for it. */
let told = "";
async function tell(client: Api, id: string, token: string, status: string) {
  told = token;
  await client.device(id, {
    token,
    environment: __DEV__ ? "sandbox" : "production",
    permission: status,
  } as components["schemas"]["Device"]);
}
export async function register(client: Api, ask = false) {
  let permission = await N.getPermissionsAsync();
  if (ask && permission.canAskAgain && !permission.granted)
    permission = await N.requestPermissionsAsync();
  if (!permission.granted) {
    await unregister(client);
    return false;
  }
  if (trial) return true;
  const id = (await Store.getItemAsync(name)) ?? Crypto.randomUUID();
  await Store.setItemAsync(name, id);
  const token = await N.getDevicePushTokenAsync();
  await tell(client, id, String(token.data), permission.status);
  return true;
}
export async function unregister(client: Api) {
  const id = await Store.getItemAsync(name);
  if (id) {
    await client.device(id);
    await Store.deleteItemAsync(name);
  }
}
/** Trial builds have no Apple push, so they ask the server while the app is open. */
function poll(client: Api) {
  let since = new Date().toISOString(),
    pending = false;
  const seen = new Set<string>();
  const timer = setInterval(
    async () => {
      if (pending) return;
      pending = true;
      try {
        if (!(await N.getPermissionsAsync()).granted) return;
        const page = await client.call<
          components["schemas"]["DesktopNotifications"]
        >("desktop/notifications?since=" + encodeURIComponent(since));
        for (const alertId of page.alertIds) {
          if (seen.has(alertId)) continue;
          seen.add(alertId);
          await N.scheduleNotificationAsync({
            content: {
              title: "VulneMobil",
              body:
                client.language === "en"
                  ? "A new alert needs your attention."
                  : "Kontrol etmen gereken yeni bir uyarı var.",
              data: { alertId },
              sound: (page.sound ?? "ghost") + ".wav",
            },
            trigger: null,
          });
        }
        since = page.asOf;
      } catch {
        /* The next round asks again. */
      } finally {
        pending = false;
      }
      // The Mac is on the same network. A server elsewhere is asked less often.
    },
    process.env.EXPO_PUBLIC_API_URL ? 30000 : 5000,
  );
  return () => clearInterval(timer);
}
export function observe(
  client: Api,
  show: (c: components["schemas"]["Cve"]) => void,
  fail: () => void,
  /** The app is in front again after a while in the background. */
  back?: () => void,
) {
  let active = true;
  async function handle(r: N.NotificationResponse | null) {
    const id = r?.notification.request.content.data.alertId;
    if (typeof id !== "string" || !active) return;
    await N.clearLastNotificationResponseAsync();
    const alert = await client.call<components["schemas"]["Alert"]>(
      "alerts/" + encodeURIComponent(id),
    );
    const c = await client.call<components["schemas"]["Cve"]>(
      "cves/" + encodeURIComponent(alert.cveId),
    );
    if (active) show(c);
  }
  const response = N.addNotificationResponseReceivedListener((r) =>
    handle(r).catch(fail),
  );
  // Asking iOS for the token here would call this listener again, without end.
  const token = N.addPushTokenListener(async ({ data }) => {
    try {
      const id = await Store.getItemAsync(name);
      const { granted, status } = await N.getPermissionsAsync();
      if (active && id && granted && String(data) !== told)
        await tell(client, id, String(data), status);
    } catch {
      /* The next start sends it. */
    }
  });
  N.getLastNotificationResponseAsync().then(handle).catch(fail);
  register(client).catch(fail);
  // The person may have changed the permission in Settings meanwhile.
  let left = false;
  const state = AppState.addEventListener("change", (next) => {
    if (next === "background") left = true;
    else if (next === "active" && left) {
      left = false;
      back?.();
      register(client).catch(() => {});
    }
  });
  const stop = trial ? poll(client) : undefined;
  return () => {
    active = false;
    stop?.();
    state.remove();
    response.remove();
    token.remove();
  };
}
