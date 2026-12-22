import { _electron as electron } from "playwright-core";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const app = await electron.launch({
  executablePath: resolve(process.env.VM_APP),
  args: ["--user-data-dir=" + resolve("out/test-profile")],
  timeout: 30000,
});
try {
  const page = await app.firstWindow();
  await page.getByText("Demo hesabıyla dene").click();
  await page.getByText("Şimdilik atla").click();
  await page.getByText("Kullanıyorum").click();
  await page.getByText("Takibe alındı").waitFor();
  await page.reload();
  await page.getByText("Yeni CVE yayımla").click();
  await page.getByText(/Sürümünü doğrula/).waitFor();
  assert.equal(await page.evaluate(() => typeof window.require), "undefined");
  await page.screenshot({ path: "out/native.png" });
} finally {
  await app.close();
}
