import { packager } from "@electron/packager";
import icons from "png2icons";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";
import { bundle } from "./server.mjs";
const version = JSON.parse(
  readFileSync("node_modules/electron/package.json"),
).version;
const arch = process.env.VM_ARCH || process.arch;
if (!["arm64", "x64"].includes(arch)) throw Error("Invalid VM_ARCH");
const electronZipDir = process.env.ELECTRON_ZIP_DIR;
if (electronZipDir) {
  const name = "electron-v" + version + "-darwin-" + arch + ".zip";
  const expected = JSON.parse(
    readFileSync("node_modules/electron/checksums.json"),
  )[name];
  if (
    createHash("sha256")
      .update(readFileSync(electronZipDir + "/" + name))
      .digest("hex") !== expected
  )
    throw Error("Bad archive");
}
writeFileSync(
  "dist/icon.icns",
  icons.createICNS(readFileSync("../../assets/icon.png"), icons.BILINEAR, 0),
);
const { trial, google } = JSON.parse(readFileSync("dist/package.json"));
if (trial && arch !== process.arch)
  throw Error("The trial server is built for this computer only");
const server = trial && (await bundle());
console.log("    Uygulama paketleniyor. İlk seferde yaklaşık 120 MB iner.");
const [folder] = await packager({
  dir: "dist",
  name: "VulneMobil",
  appBundleId: "com.vulnemobil.mac",
  appVersion: "1.0.0",
  platform: "darwin",
  arch,
  electronVersion: version,
  electronZipDir,
  asar: true,
  prune: false,
  icon: "dist/icon.icns",
  out: "out",
  overwrite: true,
  osxSign: false,
  protocols: [
    // Links from AnyAny, see docs/ANYANY.md.
    { name: "VulneMobil", schemes: ["vulnemobil"] },
    // Google's answer opens the app through this address scheme.
    ...(google
      ? [{ name: "Google", schemes: [google.split(".").reverse().join(".")] }]
      : []),
  ],
});
// Not extraResource: that makes the links inside absolute, back to this checkout.
if (server)
  cpSync(
    server,
    join(folder, "VulneMobil.app/Contents/Resources", basename(server)),
    { recursive: true, verbatimSymlinks: true },
  );
