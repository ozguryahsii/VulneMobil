import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";
const output = resolve("out/screens");
mkdirSync(output, { recursive: true });
async function launch(t, link) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1180, height: 810 },
  });
  page.setDefaultTimeout(4000);
  // Stands in for preload.cjs.
  await page.addInitScript((first) => {
    window.vm = {
      links: (fn) => {
        window.arrive = fn;
        if (first) fn(first);
      },
    };
  }, link);
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e);
  });
  t.after(() => assert.deepEqual(errors, []));
  const server = createServer((req, res) => {
    const files = {
      "/": ["index.html", "text/html; charset=utf-8"],
      "/style.css": ["style.css", "text/css"],
      "/app.js": ["app.js", "application/javascript; charset=utf-8"],
      "/icon.png": ["icon.png", "image/png"],
    };
    const f = /^\/motion-[\w-]+\.png$/.test(req.url)
      ? [req.url.slice(1), "image/png"]
      : files[req.url];
    if (!Array.isArray(f)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader("Content-Type", f[1]);
    res.end(readFileSync(resolve("dist", f[0])));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  await page.goto("http://127.0.0.1:" + server.address().port + "/");
  return {
    page,
    click: (name) => page.getByText(name, { exact: true }).first().click(),
    shot: async (name) => {
      // Cards are still on their way in right after a page change.
      await page.waitForTimeout(name === "welcome" ? 2000 : 1000);
      await page.screenshot({ path: output + "/" + name + ".png" });
    },
  };
}
test("Guest search, language and sign-in boundary", async (t) => {
  const { page, click, shot } = await launch(t);
  await shot("welcome");
  await click("Türkçe / English");
  await click("Browse as guest");
  await page.locator("input").fill("1002");
  await click("Search");
  await click("Details");
  await page.getByText("Session exposure").waitFor();
  await click("Sign in to personalize");
  await click("Try demo account");
  await click("Skip");
  await page.getByText("Feed", { exact: true }).first().waitFor();
});
test("Persist inventory, check priority, deduplicate fixes and switch account", async (t) => {
  const { page, click, shot } = await launch(t);
  await click("Demo hesabıyla dene");
  await click("Şimdilik atla");
  await click("Kullanıyorum");
  await page.getByText("Takibe alındı").waitFor();
  await page.reload();
  await click("Yeni CVE yayımla");
  await page.getByText(/Sürümünü doğrula/).waitFor();
  await click("Düzenle");
  await page.getByLabel("Sürüm", { exact: true }).fill("4.2.1");
  await click("İnternete açık · Bilmiyorum");
  await click("Kaydet");
  await page.getByText(/4.2.1.*Acil/).waitFor();
  await shot("urgent");
  await page.getByText(/Çözüm gelince bildir/).click();
  await click("Üretici yama yayımladı");
  await click("Üretici yama yayımladı");
  await page
    .getByText(/Uyarılar/)
    .first()
    .click();
  assert.equal(await page.getByText(/Yama var/).count(), 1);
  await shot("alerts");
  await click("Kaydı aç");
  await page.getByText(/Yama var/).waitFor();
  await click("Envanter");
  await click("Düzenle");
  await page.getByLabel("Sürüm", { exact: true }).fill("4.2.4");
  await click("Kaydet");
  await page.getByText(/4.2.4.*Etkilenmiyor/).waitFor();
  await click("Hesap");
  await shot("preferences");
  await click("Hesap değiştir");
  await click("Şimdilik atla");
  await click("Envanter");
  await page.getByText("Envanter boş").waitFor();
});
test("Independent confirmed-exploitation alerts without inventory", async (t) => {
  const { page, click } = await launch(t);
  await click("Demo hesabıyla dene");
  await click("Şimdilik atla");
  await click("Hesap");
  await page.getByText(/Aktif istismar bildirimleri/).click();
  await click("Yeni CVE yayımla");
  await page.getByText(/Bilinen istismar/).click();
  await page
    .getByText(/Uyarılar/)
    .first()
    .click();
  await page.getByText("Doğrulanmış aktif istismar").waitFor();
});
test("A link from another app opens the product and fills the form", async (t) => {
  const { page, click, shot } = await launch(
    t,
    "vulnemobil://incele?v=1&urun=openssh&surum=9.6p1&dagitim=ubuntu",
  );
  await page.getByText("Bağlantıdan geldi: OpenSSH 9.6p1").waitFor();
  await shot("link-held");
  await click("Demo hesabıyla dene");
  await page.getByText("9.6p1 sürümünü etkileyen açıklar · 1").waitFor();
  await shot("link");
  await click("Envanterime ekle");
  await click("Envantere ekle");
  await page.getByText("9.6p1 · ubuntu").waitFor();
  await page.evaluate(() => window.arrive("vulnemobil://incele?urun=%3Cb%3E"));
  await page.getByText("Bağlantı okunamadı").waitFor();
  await click("‹ Kapat");
  await page.evaluate(() => window.arrive("vulnemobil://baska?urun=nginx"));
  await page.getByText("9.6p1 · ubuntu").waitFor();
  assert.equal(await page.getByText(/geldi/).count(), 0);
});
