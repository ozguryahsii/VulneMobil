// Trial builds talk to the server inside the Mac app, over the local network only.
const local =
  /^(localhost|127(\.\d{1,3}){3}|[a-z0-9-]+\.local|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|169\.254(\.\d{1,3}){2})(:\d{1,5})?$/;
export function trialOrigin(input: string) {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^http:\/\//, "")
    .replace(/\/$/, "");
  const match = local.exec(host);
  if (!match) return null;
  return "http://" + host + (/:\d+$/.test(host) ? "" : ":8787");
}
export const isTrialOrigin = (origin: string) =>
  origin.startsWith("http://") && local.test(origin.slice(7));
export interface TrialServer {
  origin: string;
  code: string;
  account: "a" | "b";
}
/** The person closed Apple's or Google's sheet, which is not a failure. */
export const canceled = "Cancelled";
/**
 * iOS waits a minute for a wrong address, which looks like a frozen screen. The first
 * request also waits while the person reads the local network question, so not too short.
 */
export async function reach(origin: string) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 20000);
  try {
    const r = await fetch(origin + "/healthz", { signal: abort.signal });
    if (!r.ok) throw Error(String(r.status));
  } finally {
    clearTimeout(timer);
  }
}
export async function trialIdentity(server: TrialServer, nonce: string) {
  const r = await fetch(server.origin + "/trial/identity", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      account: server.account,
      code: server.code,
      nonce,
    }),
  });
  if (!r.ok) throw Error(String(r.status));
  return ((await r.json()) as { idToken: string }).idToken;
}
