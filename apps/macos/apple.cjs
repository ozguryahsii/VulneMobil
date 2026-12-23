// Sign in with Apple needs a program signed by the user's Apple team. mac.sh builds that
// small helper; without it the app has no Apple button.
const { app } = require("electron");
const { existsSync } = require("node:fs");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const program = join(
  app.isPackaged ? process.resourcesPath : __dirname,
  "AppleSignIn.app/Contents/MacOS/AppleSignIn",
);
const available = () => existsSync(program);

/** The nonce goes in and the token comes out through pipes, never as arguments. */
function identity(nonce) {
  return new Promise((resolve, reject) => {
    const helper = spawn(program, [], { stdio: ["pipe", "pipe", "pipe"] });
    const quit = () => helper.kill();
    app.once("will-quit", quit);
    let token = "",
      detail = "";
    helper.stdout.on("data", (part) => (token += part));
    helper.stderr.on("data", (part) => (detail = (detail + part).slice(-500)));
    helper.on("error", reject);
    helper.on("close", (code) => {
      app.off("will-quit", quit);
      if (code === 0 && token.trim()) resolve(token.trim());
      else if (code === 2) reject(Error("Cancelled"));
      else reject(Error("Apple " + (detail.trim() || code)));
    });
    helper.stdin.end(nonce + "\n");
  });
}
module.exports = { available, identity };
