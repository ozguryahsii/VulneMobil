const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  safeStorage,
  session,
  shell,
} = require("electron");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs/promises");
const { setTimeout: delay } = require("node:timers/promises");
const {
  endpoint: fixed,
  trial,
  google: googleId,
  bundleId,
} = require("./package.json");
let endpoint = fixed;
const entry = pathToFileURL(join(__dirname, "index.html")).href;
let win;
// A link from another app, kept until the page asks for it. The page checks it with the
// code of the iPhone app; nothing here opens, loads or runs it.
let link = null;
app.on("will-finish-launching", () => {
  app.on("open-url", (event, url) => {
    if (!/^vulnemobil:/i.test(url)) return;
    event.preventDefault();
    link = url.slice(0, 2049); // one more than the page accepts
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send("link");
  });
});
function handle(name, fn) {
  ipcMain.handle(name, (event, ...args) => {
    if (
      !win ||
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      event.senderFrame.url !== entry
    )
      throw Error("Invalid sender");
    return fn(...args);
  });
}
function valid(url) {
  const u = new URL(url);
  if (
    !endpoint ||
    u.origin !== endpoint ||
    !u.pathname.startsWith("/v1/") ||
    u.username ||
    u.password
  )
    throw Error("Unexpected endpoint");
  return u;
}
async function post(path, body) {
  const r = await fetch(valid(endpoint + "/v1/auth/desktop/" + path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error("Identity service unavailable");
  return r.status === 204 ? null : r.json();
}
const server = trial && require("./server.cjs");
const google = trial && googleId && require("./google.cjs");
const apple = trial && require("./apple.cjs");
let local, account;
const tell = (message, detail, type = "info") =>
  dialog.showMessageBox({ type, message, detail, buttons: ["Tamam"] });
async function begin(lan) {
  local = null;
  await server.stop();
  local = await server.start({
    lan,
    apple: [...new Set([bundleId, "com.vulnemobil.app"])],
    google: googleId ? [googleId] : [],
    crashed: (detail) => {
      local = null;
      tell(
        "Deneme sunucusu durdu",
        "Uygulamayı kapatıp yeniden aç.\n\n" + detail,
        "error",
      );
    },
  });
  endpoint = local.origin;
  watchHistory(local);
}
/** The menu tells how much of the older vulnerabilities is loaded. */
async function watchHistory(own) {
  while (local === own) {
    const { started, percent } = await trialPost("status", {}).catch(
      () => ({}),
    );
    const show = (id, visible) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(id);
      if (item) item.visible = visible;
    };
    // A label cannot change after the menu is built, so one entry stands for each tenth.
    const tenth = Math.floor((percent ?? 0) / 10);
    for (let i = 0; i <= 10; i++) show("history" + i, !!started && i === tenth);
    if (percent === 100) return;
    await delay(15000);
  }
}
async function trialPost(path, body) {
  if (!local) throw Error("Trial server is not running");
  const r = await fetch(endpoint + "/trial/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, code: local.code }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error("Trial server " + r.status);
  return r.status === 204 ? null : r.json();
}
function access() {
  if (!local?.addresses.length)
    return tell(
      "iPhone erişimi kapalı",
      "Açmak için Deneme > iPhone erişimi'ni işaretle.",
    );
  return tell(
    "iPhone'da gireceğin bilgiler",
    "Adres: " +
      local.addresses.map((a) => a.replace("http://", "")).join("\n   veya: ") +
      "\nKod: " +
      local.code +
      "\n\niPhone ve Mac aynı Wi-Fi ağında olmalı. macOS gelen bağlantılar için sorarsa izin ver.",
  );
}
function menu() {
  const step = (label, name) => ({
    label,
    click: () =>
      trialPost("step", { step: name })
        .then(() => win?.webContents.send("changed"))
        .catch((e) =>
          tell(
            "Olay işlenemedi",
            /422/.test(String(e))
              ? "Önce Deneme > Kurgusal CVE yayımla'yı seç."
              : String(e),
            "error",
          ),
        ),
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      {
        label: "Deneme",
        submenu: [
          step("Kurgusal CVE yayımla", "publish"),
          step("Üretici yama yayımladı", "patch"),
          step("Aktif istismar doğrulandı", "kev"),
          step("Kaynaklar çelişiyor", "conflict"),
          step("Kayıt geri çekildi", "withdraw"),
          step("Kaynağa ulaşılamıyor", "outage"),
          step("Kaynak yeniden erişilebilir", "recover"),
          step("Kurgusal kayıtları başa al", "reset"),
          { type: "separator" },
          {
            id: "lan",
            label: "iPhone erişimi",
            type: "checkbox",
            checked: false,
            click: async (item) => {
              const lan = item.checked;
              item.enabled = false;
              try {
                await begin(lan);
                if (lan) access();
              } catch (e) {
                item.checked = false;
                tell("Deneme sunucusu açılamadı", String(e), "error");
              } finally {
                item.enabled = true;
              }
            },
          },
          { label: "Adresi ve kodu göster", click: access },
          { type: "separator" },
          ...Array.from({ length: 11 }, (_, i) => ({
            id: "history" + i,
            label:
              i === 10
                ? "Eski güvenlik açıkları yüklendi"
                : `Eski güvenlik açıkları yükleniyor: %${i * 10}`,
            enabled: false,
            visible: false,
          })),
          { type: "separator" },
          {
            label: "Sunucu kayıtlarını aç",
            click: () => shell.openPath(server.log),
          },
        ],
      },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
}
app.whenReady().then(async () => {
  // From a source folder this would register Electron itself.
  if (app.isPackaged) app.setAsDefaultProtocolClient("vulnemobil");
  if (trial) {
    menu();
    try {
      await begin(false);
    } catch (e) {
      await tell(
        "Deneme sunucusu açılamadı",
        "Ayrıntılar: " + server.log + "\n\n" + e,
        "error",
      );
      return app.quit();
    }
  }
  const file = join(app.getPath("userData"), "session.bin");
  handle("load", async () => {
    if (!endpoint) return null;
    try {
      const data = JSON.parse(
        safeStorage.decryptString(await fs.readFile(file)),
      );
      return data.origin === endpoint ? data.session : null;
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw Error("Unable to read Keychain session");
    }
  });
  handle("save", async (s) => {
    if (!s) return fs.rm(file, { force: true });
    if (!endpoint || !safeStorage.isEncryptionAvailable())
      throw Error("Keychain unavailable");
    await fs.writeFile(
      file + ".tmp",
      safeStorage.encryptString(
        JSON.stringify({ origin: endpoint, session: s }),
      ),
      { mode: 0o600 },
    );
    await fs.rename(file + ".tmp", file);
  });
  handle("request", async (url, opts) => {
    const r = await fetch(valid(url), {
      method: opts.method,
      headers: opts.headers,
      body: opts.body,
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    return { status: r.status, body: await r.text() };
  });
  handle("open", (url) => {
    if (new URL(url).protocol === "https:") return shell.openExternal(url);
  });
  handle("endpoint", () => endpoint);
  handle("link", () => {
    const url = link;
    link = null;
    return url;
  });
  handle("account", (id) => {
    if (id !== null && !["a", "b"].includes(id)) throw Error("Invalid account");
    account = id;
  });
  handle("providers", () => ({
    apple: trial ? apple.available() : true,
    google: trial ? !!google : true,
  }));
  handle("identity", async (provider, nonce) => {
    if (!["apple", "google"].includes(provider))
      throw Error("Invalid provider");
    if (trial) {
      if (account)
        return (await trialPost("identity", { account, nonce })).idToken;
      try {
        if (provider === "apple") return await apple.identity(nonce);
        if (google) return await google.identity(win, googleId, nonce);
        throw Error("Google is not configured");
      } catch (e) {
        if (e.message !== "Cancelled")
          tell("Giriş tamamlanamadı", e.message, "error");
        throw e;
      }
    }
    const { verificationUrl, deviceCode, userCode } = await post("start", {
      provider,
      nonce,
    });
    const url = valid(verificationUrl);
    if (url.pathname !== "/v1/auth/desktop/verify" || !deviceCode || !userCode)
      throw Error("Invalid challenge");
    const answer = await dialog.showMessageBox(win, {
      message: "VulneMobil · " + userCode,
      detail:
        "Tarayıcıda aynı kodu doğrula. / Confirm this code in your browser.",
      buttons: ["Devam / Continue", "Vazgeç / Cancel"],
      cancelId: 1,
    });
    if (answer.response !== 0) throw Error("Cancelled");
    await shell.openExternal(url.href);
    const limit = Date.now() + 180000;
    while (Date.now() < limit) {
      await delay(3000);
      const result = await post("poll", { deviceCode });
      if (result?.idToken) return result.idToken;
    }
    throw Error("Expired");
  });
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) =>
    cb(
      wc === win?.webContents &&
        wc.getURL() === entry &&
        permission === "notifications",
    ),
  );
  function launch() {
    win = new BrowserWindow({
      width: 1180,
      height: 810,
      minWidth: 760,
      minHeight: 580,
      backgroundColor: "#070f24",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: join(__dirname, "preload.cjs"),
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.on("closed", () => {
      win = null;
    });
    win.loadURL(entry);
  }
  launch();
  app.on("activate", () => {
    if (!win) launch();
  });
});
app.on("window-all-closed", () => app.quit());
let stopped = !trial;
app.on("before-quit", (e) => {
  if (stopped) return;
  e.preventDefault();
  server.stop().finally(() => {
    stopped = true;
    app.quit();
  });
});
