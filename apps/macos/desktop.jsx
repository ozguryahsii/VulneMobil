import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Api } from "../mobile/api";
import Guest from "../mobile/Guest";
import LinkScreen, { Held } from "../mobile/LinkScreen";
import { receive, useLink } from "../mobile/link";
import Legal from "../mobile/Legal";
import Live from "../mobile/Live";
import { Chase } from "../mobile/scenes";
if (!__DEV__)
  window.fetch = async (url, opts) => {
    const r = await window.vm.request(url, opts);
    return new Response(r.status === 204 ? null : r.body, { status: r.status });
  };
const Demo = __DEV__ ? require("../mobile/DemoScreen").default : null;
const trial = process.env.EXPO_PUBLIC_TRIAL === "1";
let origin = process.env.EXPO_PUBLIC_API_URL;
const api = () =>
  new Api(
    origin,
    () => window.vm.load(),
    (s) => window.vm.save(s),
  );
function Desktop() {
  const [en, language] = useState(localStorage.language === "en"),
    [user, set] = useState(__DEV__ ? localStorage.active || "" : "loading"),
    [guest, visit] = useState(false),
    [legal, read] = useState(false),
    [busy, wait] = useState(false),
    [client, connect] = useState(null),
    [providers, offer] = useState({});
  const waiting = useLink();
  const l = (tr, eng) => (en ? eng : tr);
  useEffect(() => window.vm?.links?.(receive), []);
  useEffect(() => {
    if (!__DEV__) {
      (async () => {
        if (trial) {
          origin = await window.vm.endpoint();
          if (localStorage.account)
            await window.vm.account(localStorage.account);
        }
        offer(await window.vm.providers());
        connect(api());
        set((await window.vm.load()) ? "api" : "");
      })().catch(() => set(""));
    }
    function keys(e) {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key === "f") {
        e.preventDefault();
        document.querySelector("main input")?.focus();
      }
      if (/^[1-5]$/.test(e.key)) {
        document.querySelectorAll("nav button")[Number(e.key) - 1]?.click();
      }
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, []);
  async function select(id) {
    localStorage.active = id;
    set(id);
  }
  async function login(provider, account) {
    wait(true);
    try {
      if (trial) {
        await window.vm.account(account ?? null);
        if (account) localStorage.account = account;
        else localStorage.removeItem("account");
      }
      await client.login(provider, (nonce) =>
        window.vm.identity(provider, nonce),
      );
      set("api");
    } catch (e) {
      if (!/Cancelled/.test(String(e)))
        alert(l("Giriş tamamlanamadı.", "Sign-in failed."));
    } finally {
      wait(false);
    }
  }
  if (user === "loading") return <main>VulneMobil…</main>;
  if (legal && !waiting) return <Legal en={en} back={() => read(false)} />;
  if (guest)
    return (
      <Guest mock={__DEV__} en={en} login={() => visit(false)} client={api} />
    );
  if (__DEV__ && user) return <Demo key={user} user={user} exit={select} />;
  if (user === "api")
    return (
      <Live
        api={client}
        identity={window.vm.identity}
        exit={async () => {
          await window.vm.save(null);
          localStorage.removeItem("notify");
          set("");
        }}
      />
    );
  if (waiting && !waiting.link.ok)
    return <LinkScreen key={waiting.id} {...{ waiting, en }} />;
  return (
    <div className="landing">
      <div className="art">
        <Chase />
      </div>
      <section className="entry" inert={busy}>
        <div className="brand">
          <img src="icon.png" alt="" /> VulneMobil
        </div>
        <Held {...{ waiting, en }} />
        <h1>
          {l(
            "Kullandığın ürünlerdeki açıkları takip et.",
            "Track vulnerabilities in your products.",
          )}
        </h1>
        <p>
          {l(
            "Seni etkileyen kayıtları, önceliklerini ve çözüm adımlarını tek ekranda gör.",
            "See affected products, priorities and fixes in one place.",
          )}
        </p>
        <button className="primary" onClick={() => visit(true)}>
          {l("Misafir olarak göz at", "Browse as guest")}
        </button>
        {["apple", "google"]
          .filter((p) => !__DEV__ && providers[p])
          .map((p) => (
            <button key={p} onClick={() => login(p)}>
              {p === "apple" ? "Apple" : "Google"}
              {l(" ile devam et", " sign-in")}
            </button>
          ))}
        {__DEV__ ? (
          <>
            <button
              onClick={() => {
                if (!localStorage["vm-demo-A"])
                  localStorage["vm-demo-A"] = JSON.stringify({ en });
                select("A");
              }}
            >
              {l("Demo hesabıyla dene", "Try demo account")}
            </button>
            <small>
              {l(
                "DEMO · KURGUSAL VERİ · YEREL KAYIT",
                "DEMO · SAMPLE DATA · LOCAL ONLY",
              )}
            </small>
          </>
        ) : (
          trial && (
            <>
              <button onClick={() => login("apple", "a")}>
                {l("Test hesabı A ile gir", "Sign in as test account A")}
              </button>
              <button onClick={() => login("apple", "b")}>
                {l("Test hesabı B ile gir", "Sign in as test account B")}
              </button>
              <small>
                {l(
                  "DENEME · GERÇEK CVE KAYITLARI · SUNUCU BU MAC'TE",
                  "TRIAL · REAL CVE RECORDS · SERVER ON THIS MAC",
                )}
              </small>
            </>
          )
        )}
        <button
          className="lang"
          onClick={() => {
            localStorage.language = en ? "tr" : "en";
            language(!en);
          }}
        >
          Türkçe / English
        </button>
        <button className="lang" onClick={() => read(true)}>
          {l("Gizlilik ve kullanım koşulları", "Privacy and terms")}
        </button>
      </section>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Desktop />);
