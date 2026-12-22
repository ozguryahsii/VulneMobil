import React, { useState } from "react";
import { theme } from "./ui";
import { parseScore } from "./alerts";
export default function AlertSettings({
  light,
  en,
  value,
  verify,
  exploited,
  save,
}: {
  light: boolean;
  en: boolean;
  value: number | null;
  verify: boolean;
  exploited: boolean;
  save: (
    settings: Partial<{
      activeExploitation: boolean;
      generalMinCvss: number | null;
      verifyCritical: boolean;
    }>,
  ) => void;
}) {
  const [input, set] = useState(String(value ?? 9));
  const score = parseScore(input);
  const { card, text: t, button: b, field, mint } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  return card(
    <>
      {t(l("CVSS bildirimleri", "CVSS alerts"), 20)}
      {t(
        value === null ? l("Kapalı", "Off") : "CVSS ≥ " + value.toFixed(1),
        17,
        mint,
      )}
      {t(
        l(
          "Envanter gerekmez. Seçtiğin puana eşit veya daha yüksek yeni kayıtları bildir. Puansız kayıtlar dahil edilmez.",
          "No inventory required. Get alerts for new records at or above this score. Unrated records are excluded.",
        ),
      )}
      {field(l("Minimum CVSS · 0–10", "Minimum CVSS · 0–10"), input, set)}
      {score === null
        ? t(
            l(
              "0 ile 10 arasında, en fazla bir ondalık basamak gir.",
              "Enter 0 to 10 with at most one decimal place.",
            ),
          )
        : b(
            l("CVSS uyarılarını aç · ", "Enable CVSS alerts · ") +
              "CVSS ≥ " +
              score.toFixed(1),
            () => save({ generalMinCvss: score, verifyCritical: verify }),
            true,
          )}
      {value !== null &&
        b(l("CVSS uyarılarını kapat", "Disable CVSS alerts"), () =>
          save({ generalMinCvss: null, verifyCritical: verify }),
        )}
      {t(l("Doğrulanmış aktif istismar", "Confirmed exploitation"), 18)}
      {t(
        l(
          "Envanter ve CVSS eşiği gerekmez. Puanı henüz açıklanmayan açıklar da dahildir.",
          "No inventory or CVSS threshold needed. Includes unscored vulnerabilities.",
        ),
      )}
      {b(
        (exploited ? "✓ " : "○ ") +
          l("Aktif istismar bildirimleri", "Active exploitation alerts"),
        () => save({ activeExploitation: !exploited }),
        exploited,
      )}
      {t(l("Sürümü bilinmeyen ürünler", "Unknown versions"), 18)}
      {b(
        (verify ? "✓ " : "○ ") +
          l(
            "Kritik CVE başına bir kez sürümümü sor",
            "Ask once per critical CVE",
          ),
        () => save({ generalMinCvss: value, verifyCritical: !verify }),
      )}
    </>,
  );
}
