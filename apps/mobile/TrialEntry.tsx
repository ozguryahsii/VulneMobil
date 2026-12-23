import React, { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { theme } from "./ui";
import SignInButtons, { providers } from "./SignInButtons";
import { reach, trialOrigin, type TrialServer } from "./trial";
type Saved = Omit<TrialServer, "account">;
/** Without an account the person signs in with Apple or Google. */
export type Target = Saved & Partial<TrialServer>;
export default function TrialEntry({
  en,
  saved,
  browse,
  login,
}: {
  en: boolean;
  saved: Saved | null;
  browse: (server: Saved) => void;
  login: (server: Target, provider: "apple" | "google") => Promise<void>;
}) {
  const { text: t, button: b, field, card, mint } = theme();
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const [address, setAddress] = useState(saved?.origin.slice(7) ?? ""),
    [code, setCode] = useState(saved?.code ?? ""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  const wrongAddress = l(
    "Adres Mac'te gösterildiği gibi olmalı. Örnek: 192.168.1.20:8787",
    "Enter the address shown on the Mac. Example: 192.168.1.20:8787",
  );
  function server() {
    const origin = trialOrigin(address);
    fail(origin ? "" : wrongAddress);
    return origin && { origin, code: code.trim() };
  }
  async function enter(provider: "apple" | "google", account?: "a" | "b") {
    const target = server();
    if (!target || busy) return;
    wait(true);
    let reached = false;
    try {
      await reach(target.origin);
      reached = true;
      await login(account ? { ...target, account } : target, provider);
    } catch (e) {
      fail(
        account && /403/.test(String(e))
          ? l(
              "Eşleştirme kodu yanlış. Mac'teki kodu gir.",
              "Wrong pairing code. Enter the one shown on the Mac.",
            )
          : reached
            ? l("Giriş tamamlanamadı.", "Sign-in did not finish.") +
              "\n" +
              String(e)
            : l(
                "Mac'e ulaşılamadı. İki cihaz aynı Wi-Fi ağında mı? Mac'te Deneme > iPhone erişimi açık mı? iPhone'da Ayarlar > VulneMobil > Yerel Ağ izni açık mı?",
                "Cannot reach the Mac. Check that both use the same Wi-Fi, iPhone access is on in the Mac app, and Local Network is allowed in iPhone Settings.",
              ) +
              "\n" +
              String(e),
      );
    } finally {
      wait(false);
    }
  }
  return card(
    <>
      {t(l("Deneme sunucusu", "Trial server"), 18, mint)}
      {t(
        l(
          "Mac uygulamasında Deneme > iPhone erişimi'ni aç. Gösterilen adresi ve kodu yaz.",
          "Turn on Deneme > iPhone erişimi in the Mac app, then enter the address and code it shows.",
        ),
        15,
      )}
      {field(l("Mac adresi", "Mac address"), address, setAddress)}
      {field(l("Eşleştirme kodu", "Pairing code"), code, setCode)}
      {!!error && t(error, 15, "#FFD128")}
      <SignInButtons login={(provider) => enter(provider)} />
      {b(
        busy ? "…" : l("Test hesabı A ile gir", "Sign in as test account A"),
        () => enter("apple", "a"),
        !providers,
      )}
      {b(l("Test hesabı B ile gir", "Sign in as test account B"), () =>
        enter("apple", "b"),
      )}
      {b(l("Misafir olarak göz at", "Browse as guest"), () => {
        const target = server();
        if (target) browse(target);
      })}
    </>,
  );
}
