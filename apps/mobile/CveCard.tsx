import React from "react";
import type { components } from "./generated";
import { affectedVersions } from "./feed";
import { productNames } from "./planning";
import { Severity } from "./scenes";
import { localTime, theme } from "./ui";
type S = components["schemas"];

export function fixLabels(
  en: boolean,
): Record<S["Cve"]["remediation"]["status"], string> {
  const l = (tr: string, eng: string) => (en ? eng : tr);
  return {
    fixed: l("Yama var", "Patch available"),
    workaround_only: l("Geçici önlem", "Workaround"),
    not_available: l(
      "Henüz doğrulanmış bir çözüm yok.",
      "No verified fix yet.",
    ),
    conflicting: l("Kaynaklar çelişiyor", "Conflicting sources"),
    unverified: l("Doğrulanmadı", "Unverified"),
    wont_fix: l("Yama planlanmıyor", "No patch planned"),
    withdrawn: l("Geri çekildi", "Withdrawn"),
  };
}
/** A vulnerability in a list. The description waits on the detail page. */
export default function CveCard({
  cve,
  light,
  en,
  owned,
  updated = false,
  exploited = false,
  open,
}: {
  cve: S["Cve"];
  light: boolean;
  en: boolean;
  owned?: string[];
  /** Shows the last change instead of the publication, for lists in that order. */
  updated?: boolean;
  exploited?: boolean;
  open: () => void;
}) {
  const { text: t, button: b, card, mint } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const names = productNames(cve, owned);
  const versions = affectedVersions(cve, en, owned);
  return card(
    <>
      {!!names && t(names, 18)}
      {t(cve.cveId, 14, mint)}
      {t(cve.title, 20)}
      {exploited &&
        t(
          l("Bilinen istismar var", "Known to be exploited"),
          16,
          light ? "#A90023" : "#FF8089",
        )}
      {t(
        versions
          ? l("Etkilenen sürümler: ", "Affected versions: ") +
              (versions.includes("\n") ? "\n" : "") +
              versions
          : l(
              "Etkilenen sürümler kaynakta belirtilmemiş.",
              "The source does not state affected versions.",
            ),
        15,
      )}
      {t(
        "CVSS " +
          (cve.cvss[0]?.score ?? "—") +
          " · " +
          fixLabels(en)[cve.remediation.status],
      )}
      <Severity score={cve.cvss[0]?.score} light={light} />
      {t(
        updated
          ? l("Güncellendi: ", "Updated: ") + localTime(cve.modifiedAt, en)
          : l("Yayımlandı: ", "Published: ") + localTime(cve.publishedAt, en),
        13,
      )}
      {b(l("Ayrıntılar", "Details"), open, false, undefined, cve.cveId)}
    </>,
  );
}
