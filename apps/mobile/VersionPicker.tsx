import React, { useEffect, useState } from "react";
import type { Api } from "./api";
import type { components } from "./generated";
import { matching } from "./planning";
import { theme } from "./ui";
type Offer = components["schemas"]["ProductVersions"];
const STEP = 8;

/** Offers the real versions of a product, newest first. Any other version can be typed in. */
export default function VersionPicker({
  light,
  en,
  api,
  productId,
  label,
  value,
  change,
}: {
  light: boolean;
  en: boolean;
  api: Pick<Api, "call">;
  productId: string;
  label: string;
  value: string;
  change: (version: string) => void;
}) {
  const { text: t, button: b, field } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  // undefined while loading, null when the list could not be loaded.
  const [offer, receive] = useState<Offer | null>();
  const [open, expand] = useState(false);
  const [manual, type] = useState(false);
  const [wanted, seek] = useState("");
  const [shown, show] = useState(STEP);
  useEffect(() => {
    let current = true;
    receive(undefined);
    api
      .call<Offer>("products/" + encodeURIComponent(productId) + "/versions")
      .catch(() => null)
      .then((found) => current && receive(found));
    return () => {
      current = false;
    };
  }, [api, productId]);
  const choose = (version: string) => {
    change(version);
    expand(false);
    seek("");
    show(STEP);
  };
  if (offer === undefined)
    return t(l("Sürümler yükleniyor…", "Loading versions…"), 14);
  if (!offer?.versions.length)
    return (
      <>
        {field(label, value, change)}
        {t(
          offer
            ? l(
                "Bu ürün için sürüm listesi yok. Sürümünü elle yaz.",
                "There is no version list for this product. Type your version.",
              )
            : l(
                "Sürüm listesi alınamadı. Sürümünü elle yaz.",
                "The version list could not be loaded. Type your version.",
              ),
          14,
        )}
      </>
    );
  if (manual)
    return (
      <>
        {field(label, value, change)}
        {b(l("Listeden seç", "Choose from the list"), () => type(false))}
      </>
    );
  const typed = wanted.trim().slice(0, 100);
  const found = matching(offer.versions, typed);
  return (
    <>
      {t(label, 14)}
      {b(
        (value || l("Sürüm seç", "Choose a version")) + (open ? " ▴" : " ▾"),
        () => expand(!open),
        false,
        undefined,
        label,
      )}
      {open && (
        <>
          {field(l("Listede ara", "Search the list"), wanted, (text) => {
            seek(text);
            show(STEP);
          })}
          {found.slice(0, shown).map((version) => (
            <React.Fragment key={version}>
              {b((version === value ? "✓ " : "") + version, () =>
                choose(version),
              )}
            </React.Fragment>
          ))}
          {found.length > shown &&
            b(
              l("Daha fazla göster", "Show more") +
                " · " +
                (found.length - shown),
              () => show(shown + 3 * STEP),
            )}
          {!found.length &&
            b(l(`“${typed}” olarak gir`, `Use “${typed}”`), () =>
              choose(typed),
            )}
          {offer.source === "records" &&
            t(
              l(
                "Bu liste güvenlik kayıtlarında geçen sürümlerden oluşur, eksik olabilir.",
                "This list holds the versions named in vulnerability records, so some may be missing.",
              ),
              14,
            )}
        </>
      )}
      {b(
        l(
          "Sürümüm listede yok, elle gireyim",
          "My version is not listed, let me type it",
        ),
        () => {
          expand(false);
          type(true);
        },
      )}
    </>
  );
}
