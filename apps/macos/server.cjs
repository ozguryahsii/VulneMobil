// The trial server: started with the app, stopped with it.
const { app } = require("electron");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const root = app.isPackaged
  ? join(process.resourcesPath, process.platform + "-" + process.arch)
  : join(__dirname, "../server", process.platform + "-" + process.arch);
const data = join(app.getPath("userData"), "server");
let child;

/** Resolves with { origin, addresses, code } once the API answers. */
function start({ lan, apple, google, crashed }) {
  const own = spawn(
    join(root, "python/bin/python3.13"),
    [
      ...["-m", "vm.local", "--data", data],
      ...["--postgres", join(root, "postgres/native")],
      ...(lan ? ["--lan"] : []),
      ...apple.flatMap((id) => ["--apple", id]),
      ...google.flatMap((id) => ["--google", id]),
      ...(process.env.VM_TRIAL_OFFLINE === "1" ? ["--offline"] : []),
    ],
    {
      cwd: root,
      env: {
        HOME: process.env.HOME,
        PATH: "/usr/bin:/bin",
        LANG: "en_US.UTF-8",
        PYTHONPATH: join(root, "packages"),
        PYTHONDONTWRITEBYTECODE: "1",
        PYTHONNOUSERSITE: "1",
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  child = own;
  let ready = false,
    detail = "";
  own.stderr.on("data", (part) => (detail = (detail + part).slice(-2000)));
  return new Promise((resolve, reject) => {
    own.on("error", reject);
    own.on("exit", (code) => {
      if (child === own) child = null;
      if (!ready) reject(Error(detail || "Exit " + code));
      else if (!own.stopping) crashed(detail);
    });
    createInterface({ input: own.stdout }).once("line", (line) => {
      try {
        const value = JSON.parse(line);
        ready = true;
        resolve(value);
      } catch (e) {
        reject(e);
      }
    });
  });
}

/** Closing its input lets the server stop PostgreSQL first. */
async function stop() {
  const own = child;
  if (!own) return;
  own.stopping = true;
  const gone = new Promise((resolve) => own.once("exit", resolve));
  const timer = setTimeout(() => own.kill("SIGTERM"), 15000);
  own.stdin.end();
  await gone;
  clearTimeout(timer);
}
module.exports = { start, stop, log: join(data, "server.log") };
