import React, { useEffect, useState } from "react";
import AddForm from "./AddForm";
import type { Api } from "./api";
import CveCard from "./CveCard";
import CveDetail from "./CveDetail";
import type { components } from "./generated";
import { locate, versionOf, type Find, type Incele } from "./incele";
import { choose, dismiss, type Waiting } from "./link";
import { Scan } from "./scenes";
import { theme } from "./ui";
type S = components["schemas"];
type Product = S["Product"];
export type Source = {
  find: Find;
  affecting: (
    id: string,
    ask: { version?: string; distro?: string; cursor?: string },
  ) => Promise<S["ProductVulnerabilities"]>;
};

/** Only a known sender is named; the link could claim any name. */
export function origin(link: Incele, en: boolean) {
  if (link.kaynak?.toLowerCase() === "anyany")
    return en ? "From AnyAny: " : "AnyAny'den geldi: ";
  return en ? "From a link: " : "Bağlantıdan geldi: ";
}
export function describe(link: Incele, en: boolean) {
  const version = versionOf(link);
  return (
    link.urun +
    " " +
    (version ?? (en ? "(version unknown)" : "(sürüm bilinmiyor)"))
  );
}

/** On the sign-in screen: tells that the link is kept. */
export function Held({ waiting, en }: { waiting?: Waiting; en: boolean }) {
  const { text: t, card, mint } = theme();
  if (!waiting?.link.ok) return null;
  const { link } = waiting;
  return card(
    <>
      {t(origin(link, en) + describe(link, en), 18, mint)}
      {t(
        en
          ? "It opens as soon as you sign in or browse as a guest."
          : "Giriş yaptığında ya da misafir olarak göz attığında açılır.",
        14,
      )}
    </>,
  );
}

/** The product another app sent. Reads only; adding and following wait for a tap. */
export default function LinkScreen({
  waiting,
  source,
  en,
  light = false,
  busy = false,
  signIn,
  account,
}: {
  waiting: Waiting;
  /** Not needed to say that a link cannot be read. */
  source?: Source;
  en: boolean;
  light?: boolean;
  busy?: boolean;
  /** For a guest. Comes back to this screen, because the link stays. */
  signIn?: () => void;
  account?: {
    api: Pick<Api, "call">;
    save: (p: Product, version: string | null, platform: string | null) => void;
    follow: (p: Product) => React.ReactNode;
  };
}) {
  const { screen, text: t, button: b, card, field, mint } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const { id, link, product } = waiting;
  const [found, list] = useState<{ sure: boolean; items: Product[] }>();
  const [result, show] = useState<S["ProductVulnerabilities"]>();
  const [detail, open] = useState<S["PublicCve"]>();
  const [adding, add] = useState(false);
  const [manual, pick] = useState(false);
  const [query, type] = useState(link.ok ? link.urun : "");
  const [failed, fail] = useState(false);
  const [round, again] = useState(0);
  const [loading, load] = useState(false);
  const version = link.ok ? versionOf(link) : undefined;
  const distro = link.ok ? link.dagitim : undefined;

  /** Runs one request at a time; an answer that comes too late is dropped. */
  function ask<T>(work: Promise<T>, use: (answer: T) => void) {
    let current = true;
    load(true);
    fail(false);
    work
      .then((answer) => current && use(answer))
      .catch(() => current && fail(true))
      .finally(() => current && load(false));
    return () => {
      current = false;
    };
  }
  useEffect(() => {
    if (!link.ok || !source || product || found) return;
    return ask(locate(link, source.find), (answer) => {
      list(answer);
      if (!manual && answer.sure && answer.items.length === 1)
        choose(id, answer.items[0]);
    });
  }, [product, round]);
  useEffect(() => {
    show(undefined);
    open(undefined);
    add(false);
    if (!product || !source) return;
    return ask(source.affecting(product.id, { version, distro }), show);
  }, [product, round]);

  const close = b("‹ " + l("Kapat", "Close"), dismiss);
  if (!link.ok)
    return screen(
      <>
        {close}
        {link.sebep === "surum_yeni" ? (
          <>
            {t(l("Güncelleme gerekiyor", "Update required"), 25)}
            {t(
              l(
                "Bu bağlantı VulneMobil'in daha yeni bir sürümü için hazırlanmış. Uygulamayı güncelleyip yeniden dene.",
                "This link was made for a newer version of VulneMobil. Update the app and try again.",
              ),
            )}
          </>
        ) : (
          <>
            {t(l("Bağlantı okunamadı", "The link could not be read"), 25)}
            {t(
              l(
                "Bağlantıdaki bilgiler eksik ya da geçersiz.",
                "Its information is missing or not valid.",
              ),
            )}
          </>
        )}
      </>,
      undefined,
      "link-error",
      30,
    );

  if (product && adding && account)
    return screen(
      <>
        <Scan on={busy} />
        <AddForm
          {...{ light, en }}
          api={account.api}
          product={{
            id: product.id,
            name: product.name,
            vendor: product.vendorName,
          }}
          initial={version}
          platform={distro}
          close={() => add(false)}
          save={(v) => !busy && account.save(product, v, distro ?? null)}
        />
      </>,
      undefined,
      "link-add",
      32,
    );
  if (detail)
    return screen(
      <>
        {b("‹ " + (product?.name ?? link.urun), () => open(undefined))}
        <CveDetail {...{ light, en }} cve={detail} />
      </>,
      undefined,
      "link-" + detail.cveId,
      32,
    );

  const retry = failed && (
    <>
      {t(
        l(
          "Bilgi alınamadı. Bağlantını kontrol edip yeniden dene.",
          "Unable to load. Check your connection and retry.",
        ),
      )}
      {b(l("Yeniden dene", "Retry"), () => again(round + 1))}
    </>
  );
  const top = (
    <>
      {close}
      {t(origin(link, en), 14, mint)}
      {t(describe(link, en), 27)}
      <Scan on={loading || busy} />
    </>
  );
  const search = () => {
    const q = query.trim().slice(0, 100);
    if (q && source)
      ask(source.find({ q }), (items) =>
        list({ sure: false, items: items.slice(0, 20) }),
      );
  };
  if (!product)
    return screen(
      <>
        {top}
        {retry}
        {found && (
          <>
            {t(
              !found.items.length
                ? l("Bu ürün katalogda yok", "Not in the catalog")
                : found.sure
                  ? l("Hangisi?", "Which one?")
                  : l("Bunlardan biri mi?", "Is it one of these?"),
              20,
            )}
            {found.items.map((p) => (
              <React.Fragment key={p.id}>
                {b(
                  [
                    p.name,
                    p.vendorName,
                    p.cveCount !== undefined &&
                      l(p.cveCount + " kayıt", p.cveCount + " records"),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  () => choose(id, p),
                )}
              </React.Fragment>
            ))}
            {field(l("Katalogda ara", "Search the catalog"), query, type)}
            {b(l("Ara", "Search"), search)}
          </>
        )}
      </>,
      undefined,
      "link-search",
      30,
    );

  const rows = (impact: "affected" | "possible") =>
    result?.items
      .filter((i) => i.impact === impact)
      .map((i) => (
        <CveCard
          key={i.cve.cveId}
          cve={i.cve}
          {...{ light, en }}
          owned={[product.id]}
          exploited={i.exploited}
          open={() => open(i.cve)}
        />
      ));
  const affected = rows("affected"),
    possible = rows("possible");
  return screen(
    <>
      {top}
      {t([product.name, product.vendorName].filter(Boolean).join(" · "), 14)}
      {card(
        <>
          {t(
            l(
              "Sürüm, sunucunun kendi bildirdiği bilgidir. Dağıtımlar (ör. Ubuntu, Debian, RHEL) güvenlik yamalarını sürüm numarasını değiştirmeden ekleyebilir; listelenen açıklar kapatılmış olabilir.",
              "The version is what the server itself reports. Distributions (e.g. Ubuntu, Debian, RHEL) can add security patches without changing the version number, so listed vulnerabilities may already be closed.",
            ),
            14,
          )}
          {!!distro &&
            t(
              l("Bildirilen dağıtım: ", "Reported distribution: ") + distro,
              14,
            )}
        </>,
      )}
      {account ? (
        <>
          {b(
            l("Envanterime ekle", "Add to my inventory"),
            () => add(true),
            true,
          )}
          {account.follow(product)}
        </>
      ) : (
        signIn && (
          <>
            {b(l("Envanterime ekle", "Add to my inventory"), signIn, true)}
            {b(l("Takip et", "Follow"), signIn)}
            {t(
              l(
                "İkisi için de önce giriş yapman gerekir. Girişten sonra bu ekrana dönersin.",
                "Both need you to sign in first. You return to this screen afterwards.",
              ),
              14,
            )}
          </>
        )
      )}
      {retry}
      {result && (
        <>
          {version ? (
            t(
              result.affected
                ? l(
                    `${version} sürümünü etkileyen açıklar · ${result.affected}`,
                    `Vulnerabilities affecting ${version} · ${result.affected}`,
                  )
                : l(
                    `${version} sürümünü etkilediği bilinen kayıt bulunamadı`,
                    `No record is known to affect ${version}`,
                  ),
              20,
            )
          ) : (
            <>
              {t(
                l(
                  `Bilinen açıklar · ${result.possible}`,
                  `Known vulnerabilities · ${result.possible}`,
                ),
                20,
              )}
              {t(
                l(
                  "Sürüm bilinmediği için hepsi listelendi",
                  "All are listed because the version is unknown",
                ),
              )}
            </>
          )}
          {!result.affected &&
            (!!version || !result.possible) &&
            t(
              l(
                "Bu, güvenli olduğu anlamına gelmez. Eski kayıtların bir kısmında ürün ya da sürüm bilgisi yok.",
                "This does not mean that it is safe. Some older records name no product or version.",
              ),
              14,
            )}
          {affected}
          {!!version && !!possible?.length && (
            <>
              {t(
                l(
                  `Etkileyip etkilemediği belli değil · ${result.possible}`,
                  `Not clear if affected · ${result.possible}`,
                ),
                20,
              )}
              {t(
                l(
                  "Kaynaklar bu kayıtlarda etkilenen sürümleri açıkça vermiyor.",
                  "The sources do not clearly state the affected versions here.",
                ),
                14,
              )}
            </>
          )}
          {possible}
          {!!result.nextCursor &&
            b(l("Daha fazla", "More"), () => {
              if (!loading && source)
                ask(
                  source.affecting(product.id, {
                    version,
                    distro,
                    cursor: result.nextCursor!,
                  }),
                  (next) =>
                    show({ ...next, items: [...result.items, ...next.items] }),
                );
            })}
        </>
      )}
      {b(l("Başka ürün seç", "Choose another product"), () => {
        pick(true);
        choose(id, undefined);
      })}
    </>,
    undefined,
    "link-" + product.id,
    31,
  );
}
