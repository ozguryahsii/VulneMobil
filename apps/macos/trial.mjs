// Drives the real trial app with its real server. No CVE source is contacted.
//   VM_APP=path/to/VulneMobil node trial.mjs
import { _electron as electron } from "playwright-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const profile = mkdtempSync(join(tmpdir(), "vm-trial-"));
async function open() {
  const app = await electron.launch({
    executablePath: resolve(process.env.VM_APP),
    args: [
      ...(process.env.VM_APP_DIR ? [process.env.VM_APP_DIR] : []),
      ...(process.platform === "linux"
        ? ["--no-sandbox", "--password-store=basic"]
        : ["--use-mock-keychain"]),
      "--user-data-dir=" + profile,
    ],
    env: { ...process.env, VM_TRIAL_OFFLINE: "1" },
    timeout: 60000,
  });
  // Only for running this check without a Mac: Linux here has no key store.
  if (process.platform === "linux")
    await app.evaluate(({ safeStorage }) =>
      safeStorage.setUsePlainTextEncryption(true),
    );
  return app;
}
const step = (app, label) =>
  app.evaluate(
    ({ Menu }, name) =>
      Menu.getApplicationMenu()
        .items.find((i) => i.label === "Deneme")
        .submenu.items.find((i) => i.label === name)
        .click(),
    label,
  );
let app = await open();
try {
  let page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("dialog", (d) => d.accept());
  const click = (name) => page.getByText(name, { exact: true }).first().click();
  // Lets the movement of a new page end first.
  const shot = (path) =>
    page.waitForTimeout(1500).then(() => page.screenshot({ path }));
  await page.getByText("Test hesabı A ile gir").waitFor();
  await shot("out/trial-welcome.png");
  // Google's page opens in the browser with our challenge; a stray answer is ignored.
  if (process.env.VM_GOOGLE_CHECK) {
    await app.evaluate(({ dialog, shell }) => {
      const show = dialog.showMessageBox;
      // Error notes would wait for a click; the sheet with a signal closes itself.
      dialog.showMessageBox = (...args) =>
        args[1]?.signal ? show(...args) : Promise.resolve({ response: 0 });
      shell.openExternal = async (url) => void (globalThis.opened = url);
    });
    await click("Google ile devam et");
    let url;
    while (!url) {
      await page.waitForTimeout(200);
      url = await app.evaluate(() => globalThis.opened);
    }
    const sent = new URL(url),
      back = sent.searchParams.get("redirect_uri");
    assert.equal(sent.origin, "https://accounts.google.com");
    assert.equal(back, "com.googleusercontent.apps.1-test:/oauth2redirect");
    assert.ok(sent.searchParams.get("nonce").length > 30);
    const answer = (query) =>
      app.evaluate(
        ({ app }, link) => app.emit("open-url", { preventDefault() {} }, link),
        back + "?" + query,
      );
    await answer("state=wrong&code=stolen");
    await page.waitForTimeout(500);
    assert.ok(await page.locator(".entry[inert]").count());
    await answer("error=access_denied&state=" + sent.searchParams.get("state"));
    await page.locator(".entry:not([inert])").waitFor();
    // The server can reach the real key lists and refuses a token nobody signed.
    const origin = await page.evaluate(() => window.vm.endpoint());
    const part = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
    for (const provider of process.platform === "darwin"
      ? ["google", "apple"]
      : ["google"]) {
      const r = await fetch(origin + "/v1/auth/" + provider, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          idToken: [part({ alg: "RS256", kid: "x" }), part({}), "AAAA"].join(
            ".",
          ),
          nonce: "x".repeat(43),
        }),
      });
      assert.equal(r.status, 401, provider);
    }
  }
  await click("Misafir olarak göz at");
  await page.getByText("CVE-2099-1001").waitFor();
  await click("Kişiselleştirmek için giriş yap");

  await click("Test hesabı A ile gir");
  await click("Envanter");
  await page.getByLabel("Ürün").fill("Örnek");
  await click("Katalogda ara");
  await click("Kullanıyorum");
  await click("Sürüm seç ▾");
  await shot("out/trial-versions.png");
  await click("Sürümüm listede yok, elle gireyim");
  await page.getByLabel("Kullandığın sürüm").fill("4.2.1");
  await click("Envantere ekle");
  await page
    .getByText(/Geçidi · 4\.2\.1/)
    .first()
    .waitFor();
  await step(app, "Kurgusal CVE yayımla");
  await page.waitForTimeout(1500);
  await click("Yenile");
  await click("Uyarılar");
  await page.getByText(/CVE-2099-1002/).waitFor();
  await shot("out/trial-alert.png");
  await click("Aç");
  await page.getByText(/4\.2\.1 · Etkileniyor · Yüksek/).waitFor();
  await shot("out/trial-detail.png");

  // Later events change the open record without repeating an alert.
  await step(app, "Aktif istismar doğrulandı");
  await page.waitForTimeout(1500);
  await click("Yenile");
  await page.getByText(/4\.2\.1 · Etkileniyor · Acil/).waitFor();
  for (const _ of [1, 2]) {
    await step(app, "Üretici yama yayımladı");
    await page.waitForTimeout(1500);
  }
  await click("Yenile");
  await page.getByText("Yama var", { exact: true }).waitFor();
  await click("Uyarılar");
  const fixed = page.getByText("Doğrulanmış çözüm yayımlandı.");
  await fixed.first().waitFor();
  assert.equal(await fixed.count(), 1);

  // The plan: version and environments, progress, then the new version.
  await click("Aç");
  await click("Planladım");
  await page.getByLabel("Ortam sayısı").fill("8");
  await shot("out/trial-plan-form.png");
  await click("Plana ekle");
  await page.getByText("0 / 8 ortamda giderildi").waitFor();
  await click("1 ortam daha giderildi");
  await page.getByText("1 / 8 ortamda giderildi").waitFor();
  await click("Sayıları düzenle");
  await page.getByLabel("Giderilen ortam").fill("5");
  await click("Sayıları kaydet");
  await page.getByText("5 / 8 ortamda giderildi").waitFor();
  await click("Akış");
  await page
    .locator("article", { hasText: "CVE-2099-1001" })
    .getByText("Ayrıntılar")
    .click();
  await click("Planladım");
  await click("Plana ekle");
  await page.getByText("0 / 8 ortamda giderildi").waitFor();
  await shot("out/trial-plan.png");
  await click("Hepsi giderildi");
  await click("Sürüm seç ▾");
  await click("4.2.4");
  await shot("out/trial-plan-version.png");
  await click("Planı tamamla");
  // The new version settles the second plan as well.
  await click("Tamamlananlar · 2");
  assert.equal(await page.getByText(/4\.2\.1 → 4\.2\.4/).count(), 2);
  await shot("out/trial-plan-done.png");

  // A second account sees none of it.
  await click("Hesap");
  await click("Çıkış yap");
  await click("Test hesabı B ile gir");
  await click("Uyarılar");
  await page.getByText("Uyarı yok").waitFor();
  await click("Hesap");
  await click("Çıkış yap");
  await page.getByText("Test hesabı A ile gir").waitFor();
  await click("Test hesabı A ile gir");
  await click("Envanter");
  await page
    .getByText(/Geçidi · 4\.2\.4/)
    .first()
    .waitFor();

  // Data and session survive a restart, and the server left with the app.
  const origin = await page.evaluate(() => window.vm.endpoint());
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  await app.close();
  await assert.rejects(fetch(origin + "/healthz"));
  app = await open();
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await click("Envanter");
  await page
    .getByText(/Geçidi · 4\.2\.4/)
    .first()
    .waitFor();

  // A link from another app opens over the page, reads only, and adds nothing by itself.
  const arrive = (query) =>
    app.evaluate(
      ({ app }, link) => app.emit("open-url", { preventDefault() {} }, link),
      "vulnemobil://incele?" + query,
    );
  await arrive("v=1&urun=ornek%20bulut%20gecidi&surum=4.2.1&kaynak=anyany");
  // No entry has exactly this name, so the person chooses.
  const pick = () =>
    page
      .getByText(/^DEMO • Örnek Bulut Geçidi · /)
      .first()
      .click();
  await pick();
  await page.getByText(/^4\.2\.1 sürümünü etkileyen açıklar · /).waitFor();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "out/trial-link.png" });
  await click("‹ Kapat");
  assert.equal(await page.getByText(/Geçidi · 4\.2\.1/).count(), 0);
  await arrive("urun=%3Cimg%20src%3Dx%3E");
  await page.getByText("Bağlantı okunamadı").waitFor();
  await click("‹ Kapat");
  await arrive("urun=ornek%20bulut%20gecidi&surum=4.2.1");
  await pick();
  await click("Envanterime ekle");
  await click("Envantere ekle");
  await page
    .getByText(/Geçidi · 4\.2\.1/)
    .first()
    .waitFor();
  console.log("Trial app passed");
} catch (e) {
  await app
    .windows()[0]
    ?.screenshot({ path: "out/trial-failure.png" })
    .catch(() => {});
  throw e;
} finally {
  await app.close();
  rmSync(profile, { recursive: true, force: true });
}
