// Google sign-in in the system browser: authorization code with PKCE, no secret.
// The answer returns to the app through the client ID's own URL scheme.
const { app, dialog, shell } = require("electron");
const { createHash, randomBytes } = require("node:crypto");
const scheme = (client) => client.split(".").reverse().join(".");
let waiting;
app.on("open-url", (event, url) => {
  event.preventDefault();
  waiting?.(url);
});

function start(client, nonce) {
  const state = randomBytes(24).toString("base64url"),
    verifier = randomBytes(48).toString("base64url"),
    redirect = scheme(client) + ":/oauth2redirect";
  const url =
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: client,
      redirect_uri: redirect,
      response_type: "code",
      scope: "openid",
      prompt: "select_account",
      nonce,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
  return { state, verifier, redirect, url };
}

/** Null for an address that is not the answer to this request. */
function answer(url, { state, redirect }) {
  if (!url.startsWith(redirect + "?")) return null;
  const query = new URLSearchParams(url.slice(redirect.length + 1));
  if (query.get("state") !== state) return null;
  return { code: query.get("code"), error: query.get("error") };
}

async function identity(win, client, nonce) {
  const request = start(client, nonce);
  const dialogEnd = new AbortController();
  let timer;
  try {
    const result = await new Promise((resolve, reject) => {
      waiting = (url) => {
        const found = answer(url, request);
        if (found) resolve(found);
      };
      timer = setTimeout(() => reject(Error("Expired")), 300000);
      dialog
        .showMessageBox(win, {
          message: "Google ile girişi tarayıcıda tamamla",
          detail: "Complete the Google sign-in in your browser.",
          buttons: ["Vazgeç / Cancel"],
          signal: dialogEnd.signal,
        })
        .then(() => reject(Error("Cancelled")), reject);
      shell.openExternal(request.url).catch(reject);
    });
    if (!result.code) throw Error(result.error || "No code");
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: client,
        code: result.code,
        code_verifier: request.verifier,
        redirect_uri: request.redirect,
        grant_type: "authorization_code",
      }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const token = r.ok && (await r.json()).id_token;
    if (!token) throw Error("Google " + r.status);
    win.focus();
    return token;
  } finally {
    waiting = undefined;
    clearTimeout(timer);
    dialogEnd.abort();
  }
}
module.exports = { identity, start, answer };
