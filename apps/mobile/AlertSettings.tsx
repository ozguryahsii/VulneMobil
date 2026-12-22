import React, { useState } from "react";
import { theme } from "./ui";
import { parseScore } from "./alerts";
export default function AlertSettings({
  light,
  en,
  value,
  verify,
  save,
}: {
  light: boolean;
  en: boolean;
  value: number | null;
  verify: boolean;
  save: (settings: {
    generalMinCvss: number | null;
    verifyCritical: boolean;
  }) => void;
}) {
  const [input, set] = useState(String(value ?? 9));
  const score = parseScore(input);
  const { card, text: t, button: b, field, mint } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  return card(
    <>
      {t(l("Genel CVE bildirimleri", "General CVE alerts"), 20)}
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
            l("Genel uyarıları aç · ", "Enable general alerts · ") +
              "CVSS ≥ " +
              score.toFixed(1),
            () => save({ generalMinCvss: score, verifyCritical: verify }),
            true,
          )}
      {value !== null &&
        b(l("Genel uyarıları kapat", "Disable general alerts"), () =>
          save({ generalMinCvss: null, verifyCritical: verify }),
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
