import type { components } from "./generated";
import { noServer } from "./failure";
import { isTrialOrigin } from "./trial";
type S = components["schemas"];
/** An identity token, or with Apple on the iPhone also the code of the same sign-in. */
export type Proof = string | Omit<S["Reauth"], "nonce">;
const query = (ask: Record<string, string | undefined>) =>
  Object.entries(ask)
    .filter(([, value]) => value)
    .map(([name, value]) => name + "=" + encodeURIComponent(value!))
    .join("&");
export interface Feed {
  list(): Promise<S["Cve"][]>;
}
export class Api implements Feed {
  private refresh?: Promise<void>;
  private async renew(session: S["Session"]) {
    const current = await this.load();
    if (!current) throw Error("401");
    if (current.refreshToken !== session.refreshToken) return;
    if (!this.refresh)
      this.refresh = (async () => {
        try {
          const next = await this.call<S["Session"]>(
            "auth/refresh",
            "POST",
            { refreshToken: session.refreshToken },
            false,
          );
          if ((await this.load())?.refreshToken !== session.refreshToken)
            throw Error("401");
          await this.save(next);
        } catch (e) {
          if (
            String(e).includes("401") &&
            (await this.load())?.refreshToken === session.refreshToken
          )
            await this.save(null);
          throw e;
        }
      })().finally(() => {
        this.refresh = undefined;
      });
    return this.refresh;
  }
  language = "tr";
  constructor(
    private base: string,
    private load: () => Promise<S["Session"] | null>,
    private save: (session: S["Session"] | null) => Promise<void>,
  ) {
    if (!base) throw Error(noServer);
    if (
      !base.startsWith("https://") &&
      !(process.env.EXPO_PUBLIC_TRIAL === "1" && isTrialOrigin(base))
    )
      throw Error("HTTPS API gerekli");
  }
  /** Named when the server cannot be reached. */
  get host() {
    return this.base.replace(/^https?:\/\//, "");
  }
  async call<T>(
    path: string,
    method = "GET",
    body?: unknown,
    auth = true,
    retry = true,
    idempotency?: string,
  ): Promise<T> {
    const session = auth ? await this.load() : null;
    if (auth && !session) throw Error("401");
    const r = await fetch(this.base + "/v1/" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "Accept-Language": this.language,
        ...(idempotency ? { "Idempotency-Key": idempotency } : {}),
        ...(session ? { Authorization: "Bearer " + session.accessToken } : {}),
      },
      body: JSON.stringify(body),
    });
    if (r.status === 401 && session && retry) {
      await this.renew(session);
      return this.call(path, method, body, true, false, idempotency);
    }
    if (!r.ok)
      throw Error(r.status + " " + (await r.json().catch(() => ({}))).code);
    return r.status === 204 ? (undefined as T) : r.json();
  }
  async pages<T>(path: string) {
    const rows: T[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const page: { items: T[]; nextCursor: string | null } = await this.call(
        path +
          (cursor
            ? (path.includes("?") ? "&" : "?") +
              "cursor=" +
              encodeURIComponent(cursor)
            : ""),
      );
      rows.push(...page.items);
      cursor = page.nextCursor;
      if (cursor && seen.has(cursor)) throw Error("Invalid cursor");
      if (cursor) seen.add(cursor);
    } while (cursor);
    return rows;
  }
  inventory(data: S["Installation"], key: string) {
    return this.call<S["Inventory"]>(
      "inventory",
      "POST",
      data,
      true,
      true,
      key,
    );
  }
  subscribe(data: S["Subscription"], key: string) {
    return this.call<S["Interest"]>(
      "subscriptions",
      "POST",
      data,
      true,
      true,
      key,
    );
  }
  startPlan(data: S["PlanStart"], key: string) {
    return this.call<S["Plan"]>("plans", "POST", data, true, true, key);
  }
  preferences(data?: S["Preferences"]) {
    return this.call<S["Preferences"]>(
      "preferences",
      data ? "PATCH" : "GET",
      data,
    );
  }
  publicFeed(q = "", cursor?: string) {
    return this.call<S["PublicPage"]>(
      "public/cves?q=" +
        encodeURIComponent(q) +
        (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      "GET",
      undefined,
      false,
    );
  }
  /** Like publicFeed without the account, so a question is never tied to a person. */
  find = async (ask: { q?: string; cpe?: string }) =>
    (
      await this.call<S["ProductPage"]>(
        "public/products?" + query(ask),
        "GET",
        undefined,
        false,
      )
    ).items;
  affecting = (
    id: string,
    ask: { version?: string; distro?: string; cursor?: string },
  ) =>
    this.call<S["ProductVulnerabilities"]>(
      "public/products/" +
        encodeURIComponent(id) +
        "/vulnerabilities?" +
        query(ask),
      "GET",
      undefined,
      false,
    );
  async list() {
    return (await this.call<S["CvePage"]>("cves")).items;
  }
  async deleteAccount(prove: (nonce: string) => Promise<Proof>) {
    const { nonce } = await this.call<S["Challenge"]>(
      "auth/challenge",
      "POST",
      undefined,
      false,
    );
    const proven = await prove(nonce);
    const proof = await this.call<S["Delete"]>("auth/reauth", "POST", {
      nonce,
      ...(typeof proven === "string" ? { idToken: proven } : proven),
    });
    if (!proof.reauthToken) throw Error("Missing proof");
    await this.call("me", "DELETE", proof, true, false);
    await this.save(null);
  }
  async login(
    provider: "apple" | "google",
    get: (nonce: string) => Promise<Proof>,
  ) {
    const { nonce } = await this.call<S["Challenge"]>(
      "auth/challenge",
      "POST",
      undefined,
      false,
    );
    const proven = await get(nonce);
    const idToken = typeof proven === "string" ? proven : proven.idToken;
    await this.save(
      await this.call<S["Session"]>(
        "auth/" + provider,
        "POST",
        { idToken, nonce },
        false,
      ),
    );
  }
  device(id: string, data?: S["Device"]) {
    return this.call(
      "devices/" + encodeURIComponent(id),
      data ? "PUT" : "DELETE",
      data,
    );
  }
}
