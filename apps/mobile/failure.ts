export const noServer = "No server address";

/** Why a request failed, so that a server problem does not look like a bad connection. */
export function explain(e: unknown, en: boolean, host = "") {
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const error = String(e);
  const status = /^Error: (\d{3}) /.exec(error)?.[1];
  if (error.includes(noServer))
    return l(
      "Sunucu adresi ayarlanmamış. Uygulama sunucu adresiyle yeniden kurulmalı.",
      "No server address is set. The app has to be installed again with one.",
    );
  if (status === "404")
    return l(
      "Sunucu bu özelliği henüz desteklemiyor. Sunucudaki VulneMobil güncellenmeli.",
      "The server does not support this yet. VulneMobil on the server has to be updated.",
    );
  if (status === "429")
    return l(
      "Kısa sürede çok fazla istek yapıldı. Birkaç dakika sonra yeniden dene.",
      "Too many requests in a short time. Try again in a few minutes.",
    );
  // Anything that is no JSON comes from something else in front of the server.
  if (status || error.startsWith("SyntaxError"))
    return l(
      `Sunucu yanıt verdi ama bir hata oluştu${status ? ` (${status})` : ""}. Biraz sonra yeniden dene.`,
      `The server answered with an error${status ? ` (${status})` : ""}. Try again later.`,
    );
  return (
    l("Sunucuya ulaşılamıyor", "The server cannot be reached") +
    (host && ": " + host) +
    l(
      ". İnternet bağlantın çalışıyorsa sunucu kapalı olabilir.",
      ". If your internet connection works, the server may be down.",
    )
  );
}
