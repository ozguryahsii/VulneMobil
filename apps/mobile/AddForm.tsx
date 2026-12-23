import React, { useState } from "react";
import { theme } from "./ui";

/** Asks for the version before a product goes into the inventory. */
export default function AddForm({
  light,
  en,
  product,
  close,
  save,
}: {
  light: boolean;
  en: boolean;
  product: { id: string; name: string; vendor?: string };
  close: () => void;
  save: (version: string | null) => void;
}) {
  const { text: t, button: b, field } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const [version, setVersion] = useState("");
  const known = version.trim();
  return (
    <>
      {b("‹ " + l("Vazgeç", "Cancel"), close)}
      {t(product.name, 24)}
      {!!product.vendor && t(product.vendor, 14)}
      {t(l("Hangi sürümü kullanıyorsun?", "Which version do you use?"))}
      {field(l("Kullandığın sürüm", "Version in use"), version, setVersion)}
      {t(
        l(
          "Örnek: 8.3.12. Bir açığın seni etkileyip etkilemediği bu sürüme göre belirlenir.",
          "Example: 8.3.12. Whether a vulnerability affects you is decided by this version.",
        ),
        14,
      )}
      {known
        ? b(
            l("Envantere ekle", "Add to inventory"),
            () => save(known.slice(0, 100)),
            true,
          )
        : b(
            l(
              "Sürümü bilmiyorum, yine de ekle",
              "I don't know the version, add anyway",
            ),
            () => save(null),
          )}
    </>
  );
}
