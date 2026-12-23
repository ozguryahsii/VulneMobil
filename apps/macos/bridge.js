export default {
  async getItem(key) {
    return localStorage.getItem(key);
  },
  async setItem(key, value) {
    localStorage.setItem(key, value);
  },
  async removeItem(key) {
    localStorage.removeItem(key);
  },
};
export const randomUUID = () => crypto.randomUUID();
export async function getPermissionsAsync() {
  return {
    granted: Notification.permission === "granted",
    canAskAgain: Notification.permission === "default",
  };
}
export async function requestPermissionsAsync() {
  await Notification.requestPermission();
  return getPermissionsAsync();
}
export async function permission() {
  return Notification.permission === "denied"
    ? "settings"
    : Notification.permission === "granted" && localStorage.notify
      ? "on"
      : "ask";
}
export async function register(api, ask = false) {
  if (ask && Notification.permission === "default")
    await Notification.requestPermission();
  if (ask && Notification.permission === "granted")
    localStorage.setItem("notify", "1");
  return Notification.permission === "granted";
}
export async function unregister() {
  localStorage.removeItem("notify");
}
export function observe(api, show, fail) {
  let stopped = false,
    pending = false;
  const notices = new Set();
  const since = new Date().toISOString();
  let cursor = since;
  async function poll() {
    if (
      stopped ||
      pending ||
      !localStorage.notify ||
      Notification.permission !== "granted"
    )
      return;
    pending = true;
    try {
      const page = await api.call(
        "desktop/notifications?since=" + encodeURIComponent(cursor),
      );
      if (stopped) return;
      for (const id of new Set(page.alertIds)) {
        if (notices.has(id)) continue;
        const n = new Notification("VulneMobil", {
          body:
            api.language === "en"
              ? "A new alert needs your attention."
              : "Kontrol etmen gereken yeni bir uyarı var.",
        });
        notices.add(id);
        n.onclick = async () => {
          if (stopped) return;
          try {
            window.focus();
            const a = await api.call("alerts/" + encodeURIComponent(id));
            if (stopped) return;
            const c = await api.call("cves/" + encodeURIComponent(a.cveId));
            if (!stopped) show(c);
          } catch {
            if (!stopped) fail();
          }
        };
      }
      cursor = page.asOf;
    } catch {
      /* Retry on the next interval without logging personal data. */
    } finally {
      pending = false;
    }
  }
  const timer = setInterval(poll, 30000);
  const off = window.vm?.changed(poll);
  return () => {
    stopped = true;
    off?.();
    clearInterval(timer);
  };
}
