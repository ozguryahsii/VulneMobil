import { build } from "esbuild";
import { resolve } from "node:path";
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
const endpoint = process.env.VM_API_URL || "";
// The trial app starts its own server, so its address is known only at run time.
const trial = process.env.VM_TRIAL === "1";
if (trial && endpoint) throw Error("VM_TRIAL excludes VM_API_URL");
if (
  endpoint &&
  (!endpoint.startsWith("https://") || new URL(endpoint).origin !== endpoint)
)
  throw Error("VM_API_URL must be a canonical HTTPS origin");
mkdirSync("dist", { recursive: true });
const demo = !endpoint && !trial;
const google = process.env.EXPO_PUBLIC_GOOGLE_IOS_ID || "";
if (google && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(google))
  throw Error("EXPO_PUBLIC_GOOGLE_IOS_ID is not a Google client ID");
for (const file of [
  "main.cjs",
  "server.cjs",
  "google.cjs",
  "apple.cjs",
  "preload.cjs",
  "style.css",
])
  copyFileSync(file, "dist/" + file);
copyFileSync("../../assets/icon.png", "dist/icon.png");
for (const file of readdirSync("../../assets/motion"))
  copyFileSync("../../assets/motion/" + file, "dist/motion-" + file);
for (const file of readdirSync("../../assets/sounds"))
  copyFileSync("../../assets/sounds/" + file, "dist/" + file);
writeFileSync(
  "dist/package.json",
  JSON.stringify({
    name: "vulnemobil",
    productName: "VulneMobil",
    version: "1.0.0",
    main: "main.cjs",
    endpoint,
    trial,
    ...(trial && {
      google,
      bundleId: process.env.VM_BUNDLE_ID || "com.vulnemobil.deneme",
    }),
  }),
);
writeFileSync(
  "dist/index.html",
  readFileSync("index.html", "utf8").replace(
    "API_ORIGIN",
    endpoint || "'none'",
  ),
);
await build({
  entryPoints: ["desktop.jsx"],
  outfile: "dist/app.js",
  bundle: true,
  minify: true,
  jsx: "automatic",
  platform: "browser",
  define: {
    __DEV__: String(demo),
    "process.env.NODE_ENV": '"production"',
    "process.env.EXPO_PUBLIC_API_URL": JSON.stringify(endpoint),
    "process.env.EXPO_PUBLIC_TRIAL": JSON.stringify(trial ? "1" : ""),
  },
  alias: {
    react: resolve("node_modules/react"),
    "react-native": resolve("controls.jsx"),
    "expo-crypto": resolve("bridge.js"),
    "expo-notifications": resolve("bridge.js"),
    "@react-native-async-storage/async-storage": resolve("bridge.js"),
  },
  plugins: [
    {
      name: "mac",
      setup(ctx) {
        const own = {
          "./ui": "controls.jsx",
          "./push": "bridge.js",
          "./motion": "motion.jsx",
        };
        ctx.onResolve({ filter: /^\.\/(ui|push|motion)$/ }, (args) => ({
          path: resolve(own[args.path]),
        }));
      },
    },
  ],
});
// Trial builds keep the shared sample screens; released builds must not.
if (endpoint && readFileSync("dist/app.js", "utf8").includes("CVE-2099-"))
  throw Error("Demo records in API bundle");
