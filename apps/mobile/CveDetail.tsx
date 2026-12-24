import React from "react";
import { fixLabels } from "./CveCard";
import { affectedVersions } from "./feed";
import type { components } from "./generated";
import { productNames } from "./planning";
import { Severity } from "./scenes";
import { localTime, theme } from "./ui";

/** One public record, without anything about an account. */
export default function CveDetail({
  cve,
  light = false,
  en,
}: {
  cve: components["schemas"]["PublicCve"];
  light?: boolean;
  en: boolean;
}) {
  const { text: t, mint } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const versions = affectedVersions(cve, en, [], { products: 20, ranges: 20 });
  return (
    <>
      {!!productNames(cve) && t(productNames(cve), 18)}
      {t(cve.cveId, 16, mint)}
      {t(cve.title, 25)}
      {t(cve.summary)}
      {t("CVSS " + (cve.cvss[0]?.score ?? "—"))}
      <Severity score={cve.cvss[0]?.score} light={light} />
      {!!versions &&
        t(l("Etkilenen sürümler:\n", "Affected versions:\n") + versions)}
      {t(fixLabels(en)[cve.remediation.status], 20)}
      {t(
        [
          ...cve.remediation.fixedVersions,
          ...cve.remediation.steps,
          ...cve.remediation.workarounds,
          ...cve.remediation.verification,
        ].join("\n") || l("Doğrulanmış çözüm yok.", "No verified fix."),
      )}
      {t(
        l("Yayımlandı: ", "Published: ") +
          localTime(cve.publishedAt, en) +
          "\n" +
          l("Güncellendi: ", "Updated: ") +
          localTime(cve.modifiedAt, en),
        14,
      )}
    </>
  );
}
