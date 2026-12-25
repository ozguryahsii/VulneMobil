// Read-only contract smoke test. Never print tokens, payloads, or personal IDs.
const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const mobile = createRequire(resolve(__dirname, "../apps/mobile/package.json"));
const Ajv = mobile("ajv/dist/2020").default;
const formats = mobile("ajv-formats");
const spec = JSON.parse(
  readFileSync(resolve(__dirname, "../contracts/openapi.yaml"), "utf8"),
);
const ajv = formats(new Ajv({ strict: false }));
const self = process.argv.includes("--self-test");
const token = self ? "synthetic" : process.env.VM_TEST_BEARER;
const base = self ? "https://example.invalid" : process.env.VM_TEST_ORIGIN;
const list = [
  "me",
  "inventory",
  "products",
  "vendors",
  "subscriptions",
  "cves",
  "findings",
  "plans",
  "bookmarks",
  "alerts",
  "preferences",
  "sources/status",
  "desktop/notifications",
];
async function check(path, auth, language) {
  const route = "/v1/" + path;
  const op = spec.paths[route].get;
  const media = op.responses[200].content["application/json"];
  const query =
    path === "cves"
      ? "?sort=personal"
      : path === "desktop/notifications"
        ? "?since=" + encodeURIComponent(new Date().toISOString())
        : "";
  const response = self
    ? Response.json(media.example)
    : await fetch(base + route + query, {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          "Accept-Language": language,
          ...(auth ? { Authorization: "Bearer " + token } : {}),
        },
      });
  if (response.status !== 200) throw Error("HTTP " + response.status);
  const data = await response.json();
  const validate = ajv.compile({
    components: spec.components,
    ...media.schema,
  });
  if (!validate(data))
    throw Error("Schema mismatch " + validate.errors[0].instancePath);
  if (path === "public/cves" && data.items.some((c) => c.matches.length))
    throw Error("Public feed contains personal data");
}
async function main() {
  if (!base) throw Error("Set VM_TEST_ORIGIN or pass --self-test");
  const url = new URL(base);
  if (
    url.origin !== base ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    )
  )
    throw Error("Expected HTTPS or loopback origin without path");
  console.log(
    self
      ? "Fixture self-test, no requests"
      : token
        ? "Authenticated staging checks"
        : "Guest-only staging checks",
  );
  const checks = [
    ["public/cves", false, "tr"],
    ["public/cves", false, "en"],
    ["public/products", false, "tr"],
    ...(token ? list.map((p) => [p, true, "tr"]) : []),
  ];
  for (const args of checks) {
    try {
      await check(...args);
      console.log("OK", args[0], args[2]);
    } catch (e) {
      process.exitCode = 1;
      console.error(
        "FAIL",
        args[0],
        /^(HTTP [0-9]+|Schema mismatch)/.test(e.message)
          ? e.message
          : "Request or validation error",
      );
    }
  }
}
main().catch(() => {
  console.error(
    "Check VM_TEST_ORIGIN and dependencies. Use --self-test for offline validation.",
  );
  process.exitCode = 1;
});
