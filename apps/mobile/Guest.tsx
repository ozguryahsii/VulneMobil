import Storage from "@react-native-async-storage/async-storage";
import { publicSnapshot, restorePublic } from "./publicCache";
import React, { useEffect, useMemo, useState } from "react";
import CveCard from "./CveCard";
import CveDetail from "./CveDetail";
import LinkScreen, { type Source } from "./LinkScreen";
import { useLink } from "./link";
import { Scan } from "./scenes";
import { localTime, theme } from "./ui";
import type { Api } from "./api";
import type { components } from "./generated";
type Page = components["schemas"]["PublicPage"];
export default function Guest({
  signedIn = false,
  mock,
  en,
  login,
  client,
}: {
  signedIn?: boolean;
  mock: boolean;
  en: boolean;
  login: () => void;
  client: () => Api;
}) {
  const cacheKey =
    "public-feed-v1-" +
    (en ? "en" : "tr") +
    "-" +
    (process.env.EXPO_PUBLIC_API_URL ?? "");
  const [offline, markOffline] = useState(false);
  const [q, search] = useState(""),
    [applied, apply] = useState(""),
    [page, set] = useState<Page>(),
    [detail, open] = useState<Page["items"][number]>(),
    [busy, wait] = useState(false),
    [failed, fail] = useState(false);
  const { screen, text: t, button: b, card, field, mint } = theme();
  const l = (tr: string, eng: string) => (en ? eng : tr);
  async function load(more = false) {
    if (busy) return;
    const query = more ? applied : q.trim();
    wait(true);
    fail(false);
    try {
      let result: Page;
      if ((__DEV__ || process.env.EXPO_PUBLIC_TRIAL === "1") && mock) {
        const { record } = require("./demo") as typeof import("./demo");
        result = {
          items: [2, 1]
            .map((id) => record(id, true, en))
            .filter((c) =>
              (
                c.cveId +
                " " +
                c.title +
                " " +
                l("Örnek Bulut Geçidi", "Sample Cloud Gateway")
              )
                .toLowerCase()
                .includes(query.toLowerCase()),
            ),
          nextCursor: null,
          asOf: "2026-01-01T12:00:00Z",
        };
      } else {
        const api = client();
        api.language = en ? "en" : "tr";
        result = await api.publicFeed(
          query,
          more ? (page?.nextCursor ?? undefined) : undefined,
        );
      }
      if (!mock && !more && !query) {
        try {
          await Storage.setItem(
            cacheKey,
            JSON.stringify(publicSnapshot(result)),
          );
        } catch {}
      }
      markOffline(false);
      apply(query);
      set(
        more && page
          ? { ...result, items: [...page.items, ...result.items] }
          : result,
      );
    } catch {
      if (!mock && !more && !query) {
        const cached = restorePublic(
          await Storage.getItem(cacheKey).catch(() => null),
        );
        if (cached) {
          set(cached);
          markOffline(true);
          apply("");
          return;
        }
      }
      fail(true);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  const waiting = useLink();
  const source = useMemo((): Source => {
    if ((__DEV__ || process.env.EXPO_PUBLIC_TRIAL === "1") && mock)
      return (require("./demo") as typeof import("./demo")).shelf(en);
    try {
      const api = client();
      api.language = en ? "en" : "tr";
      return api;
    } catch (e) {
      // Without a server address there is no client. The screen says so.
      const fail = () => Promise.reject(e);
      return { find: fail, affecting: fail };
    }
  }, [mock, en]);
  if (waiting)
    return (
      <LinkScreen
        key={waiting.id}
        {...{ waiting, source, en }}
        signIn={login}
      />
    );
  return screen(
    <>
      {t(
        (mock ? "DEMO · " : "") +
          (signedIn
            ? l("Genel kayıtlar", "Public records")
            : l("Misafir", "Guest")),
        14,
        mint,
      )}
      {offline &&
        page &&
        t(
          l(
            "Çevrimdışı · Son genel kayıtlar ",
            "Offline · Last public records ",
          ) + localTime(page.asOf, en),
          15,
          "#FFD128",
        )}
      {detail ? (
        <>
          {b("‹ " + l("Genel akış", "General feed"), () => open(undefined))}
          <CveDetail cve={detail} en={en} />
        </>
      ) : (
        <>
          {t(l("Genel akış", "General feed"), 30)}
          {field(l("CVE veya ürün ara", "Search CVE or product"), q, search)}
          {b(busy ? "…" : l("Ara", "Search"), () => load())}
          <Scan on={busy} />
          {failed &&
            t(
              l(
                "Akış güncellenemedi. Yeniden dene.",
                "Unable to update. Retry.",
              ),
            )}
          {page && t(localTime(page.asOf, en), 13)}
          {page &&
            !page.items.length &&
            t(l("Kayıt bulunamadı.", "No results."))}
          {page?.items.map((c) => (
            <CveCard
              key={c.cveId}
              cve={c}
              light={false}
              en={en}
              open={() => open(c)}
            />
          ))}
          {page?.nextCursor && b(l("Daha fazla", "More"), () => load(true))}
        </>
      )}
    </>,
    signedIn
      ? b(l("Hesabıma dön", "Back to account"), login)
      : card(
          <>
            {t(
              l(
                "Ürün eklemeden CVSS puanına göre bildirim al.",
                "Get alerts by CVSS score without adding products.",
              ),
              14,
            )}
            {b(
              l("Kişiselleştirmek için giriş yap", "Sign in to personalize"),
              login,
              true,
            )}
          </>,
        ),
    detail?.cveId ?? "feed",
    detail ? 20 : 0,
  );
}
