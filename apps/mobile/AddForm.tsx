import React, { useState } from "react";
import type { Api } from "./api";
import { theme } from "./ui";
import VersionPicker from "./VersionPicker";

/** Asks for the version before a product goes into the inventory. */
export default function AddForm({
  light,
  en,
  api,
  product,
  initial = "",
  platform,
  close,
  save,
}: {
  light: boolean;
  en: boolean;
  api: Pick<Api, "call">;
  product: { id: string; name: string; vendor?: string };
  /** Filled in beforehand; the person can still change it. */
  initial?: string;
  platform?: string;
  close: () => void;
  save: (version: string | null) => void;
}) {
  const { text: t, button: b } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const [version, setVersion] = useState(initial);
  const known = version.trim();
  return (
    <>
      {b("‹ " + l("Vazgeç", "Cancel"), close)}
      {t(product.name, 24)}
      {!!product.vendor && t(product.vendor, 14)}
      {t(l("Hangi sürümü kullanıyorsun?", "Which version do you use?"))}
      <VersionPicker
        {...{ light, en, api }}
        productId={product.id}
        label={l("Kullandığın sürüm", "Version in use")}
        value={version}
        change={setVersion}
      />
      {!!platform && t(l("Platform: ", "Platform: ") + platform, 14)}
      {t(
        l(
          "Bir açığın seni etkileyip etkilemediği bu sürüme göre belirlenir.",
          "Whether a vulnerability affects you is decided by this version.",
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
