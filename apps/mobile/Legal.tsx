import React, { useState } from "react";
import { theme } from "./ui";
// The server shows the same file as a web page, which the App Store asks for.
import legal from "../../backend/vm/legal.json";
export default function Legal({
  en,
  light = false,
  back,
}: {
  en: boolean;
  light?: boolean;
  back: () => void;
}) {
  const [part, show] = useState<"privacy" | "terms">("privacy");
  const { screen, text: t, button: b, card, mint } = theme(light);
  const words = en ? legal.en : legal.tr;
  return screen(
    <>
      {b("‹ " + (en ? "Back" : "Geri"), back)}
      {(["privacy", "terms"] as const).map((name) => (
        <React.Fragment key={name}>
          {b((part === name ? "✓ " : "○ ") + words[name].title, () =>
            show(name),
          )}
        </React.Fragment>
      ))}
      {t(words[part].title, 25)}
      {t(words.date + ": " + legal.updated, 13)}
      {legal.operator
        ? t(words.by + ": " + legal.operator + " · " + legal.contact, 14)
        : t(words.draft, 14, mint)}
      {words[part].parts.map(([title, body]) =>
        card(
          <>
            {t(title, 18)}
            {t(body)}
          </>,
          title,
        ),
      )}
    </>,
    undefined,
    part,
  );
}
