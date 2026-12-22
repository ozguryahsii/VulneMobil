import * as Crypto from "expo-crypto";
import * as N from "expo-notifications";
import * as Store from "expo-secure-store";
import { Api } from "./api";
import type { components } from "./generated";
const name = "vm-device-id";
export async function register(client: Api, ask = false) {
  let permission = await N.getPermissionsAsync();
  if (ask && permission.canAskAgain && !permission.granted)
    permission = await N.requestPermissionsAsync();
  if (!permission.granted) {
    await unregister(client);
    return false;
  }
  const id = (await Store.getItemAsync(name)) ?? Crypto.randomUUID();
  await Store.setItemAsync(name, id);
  const token = await N.getDevicePushTokenAsync();
  await client.device(id, {
    token: String(token.data),
    environment: __DEV__ ? "sandbox" : "production",
    permission: permission.status,
  });
  return true;
}
export async function unregister(client: Api) {
  const id = await Store.getItemAsync(name);
  if (id) {
    await client.device(id);
    await Store.deleteItemAsync(name);
  }
}
export function observe(
  client: Api,
  show: (c: components["schemas"]["Cve"]) => void,
  fail: () => void,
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
  const token = N.addPushTokenListener(() => register(client).catch(fail));
  N.getLastNotificationResponseAsync().then(handle).catch(fail);
  register(client).catch(fail);
  return () => {
    active = false;
    response.remove();
    token.remove();
  };
}
