// Collects everything the trial server needs into server/<platform>-<arch>, so the app
// runs without Python, PostgreSQL or Docker on the Mac. Archives are pinned by hash.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  lstatSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const PYTHON = "3.13.14";
const RELEASE = "20260718";
const POSTGRES = "17.12.0-beta.19";
const targets = {
  "darwin-arm64": {
    triple: "aarch64-apple-darwin",
    python: "06469835e1b0f73bcdb6c498a1d60ce579cc43a980754490a6f1e30062f43850",
    postgres:
      "5a435d53feed0859e9bb6eac0fef14da83cbd1a14e665a77921de8dd62f2b2ed",
  },
  "darwin-x64": {
    triple: "x86_64-apple-darwin",
    python: "93ec3863e3265ed87382a9216d2e973b47ab7ef330b496c0249bfc2bfc164cee",
    postgres:
      "4ce2346c8ec4770c694f14db2e0c9c9be780e432fb3beb9c8e03ba95f53564ee",
  },
  "linux-x64": {
    triple: "x86_64-unknown-linux-gnu",
    python: "571a710c62520b26dbadbd16e8850e24565c01dea94440223bc16caa21614021",
    postgres:
      "f9d4f8a45653a6cbebc1f988fcb0f07861723ce76908121bb5ad619ec7269ec9",
  },
};

const backend = resolve(import.meta.dirname, "../../backend");
const cache = resolve(import.meta.dirname, "server/cache");
const run = (program, args) =>
  execFileSync(program, args, { stdio: ["ignore", "ignore", "inherit"] });

async function archive(url, hash, title) {
  const file = join(cache, hash + ".tgz");
  if (!existsSync(file)) {
    // curl honours the proxy settings of the machine, fetch does not.
    // A stalled download is given up and tried again instead of waiting for ever.
    console.log("    İniyor: " + title);
    run("curl", [
      ...["-fL", process.stderr.isTTY ? "--progress-bar" : "-sS"],
      ...["--retry", "3", "--speed-limit", "1000", "--speed-time", "60"],
      ...["-o", file + ".tmp", url],
    ]);
    renameSync(file + ".tmp", file);
  }
  if (createHash("sha256").update(readFileSync(file)).digest("hex") !== hash) {
    rmSync(file);
    throw Error("Bad archive " + url);
  }
  return file;
}

function interpreter(name) {
  const file =
    `cpython-${PYTHON}%2B${RELEASE}-${targets[name].triple}` +
    "-install_only_stripped.tar.gz";
  return archive(
    `https://github.com/astral-sh/python-build-standalone/releases/download/${RELEASE}/${file}`,
    targets[name].python,
    "sunucu",
  );
}

/** The npm package cannot carry symlinks, and repeats some libraries. */
function link(root) {
  const links = JSON.parse(
    readFileSync(join(root, "native/pg-symlinks.json"), "utf8"),
  );
  for (const { source, target } of links) {
    const from = resolve(root, source),
      to = resolve(root, target);
    if (![from, to].every((p) => p.startsWith(root + "/")))
      throw Error("Unexpected link");
    rmSync(to, { force: true });
    symlinkSync(relative(dirname(to), from), to);
  }
  const seen = new Map();
  const lib = join(root, "native/lib");
  for (const name of readdirSync(lib)) {
    const path = join(lib, name);
    if (!lstatSync(path).isFile()) continue;
    const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (seen.has(hash)) {
      rmSync(path);
      symlinkSync(seen.get(hash), path);
    } else seen.set(hash, name);
  }
}

/** Always for the computer it runs on: packages are picked by its own Python. */
export async function bundle() {
  const name = process.platform + "-" + process.arch;
  const target = targets[name];
  if (!target) throw Error("No trial server for " + name);
  mkdirSync(cache, { recursive: true });
  const out = resolve(import.meta.dirname, "server", name);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  run("tar", ["-xzf", await interpreter(name), "-C", out]);
  const python = join(out, "python/bin/python3.13");
  const packages = join(out, "packages");
  console.log("    Sunucu kitaplıkları hazırlanıyor");
  run(python, [
    ...["-m", "pip", "install", "--quiet", "--disable-pip-version-check"],
    ...["--no-deps", "--require-hashes", "--only-binary=:all:"],
    ...["--target", packages, "-r", join(backend, "requirements.txt")],
  ]);
  cpSync(join(backend, "vm"), join(packages, "vm"), {
    recursive: true,
    filter: (p) => !p.endsWith("__pycache__"),
  });
  // The app bundle is sealed by its signature, so nothing may be compiled later.
  run(python, [
    ...["-m", "compileall", "-q", "--invalidation-mode", "unchecked-hash"],
    packages,
  ]);

  const postgres = join(out, "postgres");
  mkdirSync(postgres);
  const url =
    `https://registry.npmjs.org/@embedded-postgres/${name}/-/` +
    `${name}-${POSTGRES}.tgz`;
  run("tar", [
    ...[
      "-xzf",
      await archive(url, target.postgres, "veritabanı"),
      "-C",
      postgres,
    ],
    "--strip-components=1",
  ]);
  link(postgres);
  return out;
}

if (process.argv[1] === import.meta.filename) console.log(await bundle());
