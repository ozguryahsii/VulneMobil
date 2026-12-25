import * as Crypto from "expo-crypto";
import * as Browser from "expo-web-browser";
// Google's sign-in page in the system browser sheet, with a one-time code (PKCE).
// The free Google Sign-In module cannot send our challenge as the nonce, and the
// server refuses a token without it. An iOS client has no secret.
export const googleId = process.env.EXPO_PUBLIC_GOOGLE_IOS_ID ?? "";
const suffix = ".apps.googleusercontent.com";
const urlSafe = (base64: string) =>
  base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () =>
  Array.from(Crypto.getRandomBytes(32), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
const query = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([key, value]) => key + "=" + encodeURIComponent(value))
    .join("&");
/** Returns null when the person closes the sheet. */
export async function googleIdentity(nonce: string): Promise<string | null> {
  if (!googleId.endsWith(suffix)) throw Error("Google iOS ID eksik");
  const redirect =
    "com.googleusercontent.apps." +
    googleId.slice(0, -suffix.length) +
    ":/oauth2redirect";
  const verifier = random(),
    state = random();
  const challenge = urlSafe(
    await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      verifier,
      { encoding: Crypto.CryptoEncoding.BASE64 },
    ),
  );
  const result = await Browser.openAuthSessionAsync(
    "https://accounts.google.com/o/oauth2/v2/auth?" +
      query({
        client_id: googleId,
        redirect_uri: redirect,
        response_type: "code",
        scope: "openid profile",
        nonce,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
        prompt: "select_account",
      }),
    redirect,
  );
  if (result.type !== "success") return null;
  const answer = Object.fromEntries(
    (result.url.split("?")[1] ?? "")
      .split("#")[0]
      .split("&")
      .map((pair) => pair.split("=").map(decodeURIComponent)),
  );
  if (!result.url.startsWith(redirect + "?") || answer.state !== state)
    throw Error("Google: state");
  if (answer.error === "access_denied") return null;
  if (!answer.code) throw Error("Google: " + (answer.error ?? "code"));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: query({
      client_id: googleId,
      code: answer.code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirect,
    }),
  });
  const token = await r.json().catch(() => ({}));
  if (!r.ok || typeof token.id_token !== "string")
    throw Error("Google: " + (token.error ?? r.status));
  return token.id_token;
}
