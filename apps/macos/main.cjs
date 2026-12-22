const {
  app,
  BrowserWindow,
  ipcMain,
  safeStorage,
  session,
  shell,
} = require("electron");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { endpoint } = require("./package.json");
const entry = pathToFileURL(join(__dirname, "index.html")).href;
let win;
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
app.whenReady().then(() => {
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
  handle("identity", async (provider, nonce) => {
    if (!["apple", "google"].includes(provider))
      throw Error("Invalid provider");
    const { verificationUrl, deviceCode, userCode } = await post("start", {
      provider,
      nonce,
    });
    const url = valid(verificationUrl);
    if (url.pathname !== "/v1/auth/desktop/verify" || !deviceCode || !userCode)
      throw Error("Invalid challenge");
    const { dialog } = require("electron");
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
