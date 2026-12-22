import React, { useState, useEffect } from "react";
import { theme } from "./ui";
import type { Api } from "./api";
import type { components } from "./generated";
type Page = components["schemas"]["PublicPage"];
export default function Guest({
  mock,
  en,
  login,
  client,
}: {
  mock: boolean;
  en: boolean;
  login: () => void;
  client: () => Api;
}) {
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
      if (__DEV__ && mock) {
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
      apply(query);
      set(
        more && page
          ? { ...result, items: [...page.items, ...result.items] }
          : result,
      );
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    load();
  }, []);
  return screen(
    <>
      {t((mock ? "DEMO · " : "") + l("Misafir", "Guest"), 14, mint)}
      {detail ? (
        <>
          {b("‹ " + l("Genel akış", "General feed"), () => open(undefined))}
          {t(detail.cveId, 16, mint)}
          {t(detail.title, 25)}
          {t(detail.summary)}
          {t("CVSS " + (detail.cvss[0]?.score ?? "—"))}
          {t(l("Çözüm", "Remediation"), 20)}
          {t(
            [
              ...detail.remediation.fixedVersions,
              ...detail.remediation.steps,
              ...detail.remediation.workarounds,
              ...detail.remediation.verification,
            ].join("\n") || l("Doğrulanmış çözüm yok.", "No verified fix."),
          )}
          {t(detail.modifiedAt, 14)}
        </>
      ) : (
        <>
          {t(l("Genel akış", "General feed"), 30)}
          {field(l("CVE veya ürün ara", "Search CVE or product"), q, search)}
          {b(busy ? "…" : l("Ara", "Search"), () => load())}
          {failed &&
            t(
              l(
                "Akış güncellenemedi. Yeniden dene.",
                "Unable to update. Retry.",
              ),
            )}
          {page && t(page.asOf, 13)}
          {page &&
            !page.items.length &&
            t(l("Kayıt bulunamadı.", "No results."))}
          {page?.items.map((c) =>
            card(
              <>
                {t(c.cveId, 15, mint)}
                {t(c.title, 20)}
                {t("CVSS " + (c.cvss[0]?.score ?? "—"))}
                {b(l("Ayrıntılar", "Details"), () => open(c))}
              </>,
              c.cveId,
            ),
          )}
          {page?.nextCursor && b(l("Daha fazla", "More"), () => load(true))}
        </>
      )}
    </>,
    card(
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
  );
}
