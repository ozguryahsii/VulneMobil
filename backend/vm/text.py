"""Server-side wording in Turkish and English."""

ERRORS = {
    "invalid_session": ("Oturum geçersiz veya süresi doldu.", "Session is invalid or expired."),
    "invalid_identity": ("Kimlik doğrulanamadı.", "Identity could not be verified."),
    "nonce_missing": (
        "Kimlik belirteci bu giriş isteğine bağlı değil.",
        "The identity token is not bound to this sign-in request.",
    ),
    "provider_unavailable": (
        "Giriş sağlayıcısına ulaşılamıyor.",
        "The sign-in provider is unavailable.",
    ),
    "provider_not_configured": (
        "Bu giriş yöntemi henüz yapılandırılmadı.",
        "This sign-in method is not configured yet.",
    ),
    "forbidden": ("Bu işleme izin verilmiyor.", "This action is not allowed."),
    "not_found": ("Kayıt bulunamadı.", "Record not found."),
    "conflict": (
        "Kayıt başka bir yerde değişti. Yenile ve tekrar dene.",
        "The record changed elsewhere. Refresh and retry.",
    ),
    "idempotency_conflict": (
        "Bu istek anahtarı farklı bir içerikle kullanıldı.",
        "This request key was used with different content.",
    ),
    "still_affected": (
        "Girdiğin yeni sürüm de bu açıktan etkileniyor.",
        "The new version you entered is affected by this vulnerability too.",
    ),
    "not_affected": (
        "Girdiğin sürüm bu açığın etkilediği aralıkta değil.",
        "The version you entered is outside the affected range.",
    ),
    "validation": ("İstek alanlarını kontrol et.", "Check the request fields."),
    "rate_limited": ("Çok fazla deneme. Biraz bekle.", "Too many attempts. Wait a moment."),
    "method_not_allowed": ("Bu yöntem desteklenmiyor.", "Method not allowed."),
    "internal": ("Beklenmeyen sunucu hatası.", "Unexpected server error."),
}
REASONS = {
    "in_range": (
        "Beyan ettiğin sürüm etkilenen aralıkta",
        "The version you entered is in the affected range",
    ),
    "out_of_range": (
        "Beyan ettiğin sürüm etkilenen aralığın dışında",
        "The version you entered is outside the affected range",
    ),
    "platform": ("Etkilenen platform farklı", "A different platform is affected"),
    "conflict": ("Kaynaklar çelişiyor", "Sources disagree"),
    "format": ("Sürüm biçimi karşılaştırılamadı", "The version format cannot be compared"),
    "ambiguous": ("Sürüm yeterince ayrıntılı değil", "The version is not specific enough"),
    "unlisted": ("Sürüm kaynakta listelenmiyor", "The source does not list this version"),
    "exploited": ("Doğrulanmış aktif istismar var", "Confirmed active exploitation"),
    "internet": ("Kurulum internete açık", "The installation is internet facing"),
    "critical": ("Kurulum iş için kritik", "The installation is business critical"),
    "withdrawn": ("Kayıt geri çekildi", "The record was withdrawn"),
}
MISSING = {
    "version": ("Sürümünü doğrula", "Check your version"),
    "platform": ("Platformunu belirt", "Enter your platform"),
    "source": ("Üretici kaynağını kontrol et", "Check the vendor source"),
}
ALERTS = {
    "urgent": ("Acil: {p} kurulumun etkileniyor.", "Urgent: your {p} installation is affected."),
    "high": (
        "Yüksek öncelik: {p} kurulumun etkileniyor.",
        "High priority: your {p} installation is affected.",
    ),
    "check": (
        "{p} kurulumun etkilenebilir. Sürümünü doğrula.",
        "Your {p} installation may be affected. Check your version.",
    ),
    "review": ("{p} için incelenecek yeni kayıt.", "New record to review for {p}."),
    "general": (
        "CVSS {s} puanı seçtiğin eşiğe ulaştı.",
        "CVSS score {s} reached your threshold.",
    ),
    "patch": ("Doğrulanmış çözüm yayımlandı.", "A verified fix is available."),
    "exploited": ("Doğrulanmış aktif istismar.", "Confirmed active exploitation."),
    "source": ("Kaynak: {src}.", "Source: {src}."),
    "withdrawn": ("Bu kayıt geri çekildi.", "This record was withdrawn."),
}
FIX = {
    "step": (
        "Yedek al. Üretici kaynağını izleyerek sürüm dalına uygun düzeltilmiş sürüme güncelle: {v}.",
        "Back up. Follow the vendor source and update to the fixed release of your branch: {v}.",
    ),
    "patch_link": (
        "Üreticinin yama bağlantısındaki yönergeleri izle.",
        "Follow the instructions in the vendor patch link.",
    ),
    "verify": (
        "Güncellemeden sonra yüklü sürümü üretici kaynağındaki düzeltilmiş sürümle karşılaştır.",
        "After updating, compare the installed version with the fixed version in the vendor source.",
    ),
}
# The banner names the product and the vulnerability. The version stays in the app.
PUSH = {
    "one": ("{p} için yeni uyarı: {c}", "New alert for {p}: {c}"),
    "bare": ("Yeni uyarı: {c}", "New alert: {c}"),
    "many": (
        "{n} yeni uyarın var. En önemlisi {p}: {c}",
        "You have {n} new alerts. The most important is {p}: {c}",
    ),
    "many_bare": (
        "{n} yeni uyarın var. En önemlisi {c}",
        "You have {n} new alerts. The most important is {c}",
    ),
}


def push(lang: str, cve_id: str, product: str | None, count: int = 1) -> str:
    key = ("many" if count > 1 else "one") if product else ("many_bare" if count > 1 else "bare")
    return pick(PUSH[key], lang).format(p=product, c=cve_id, n=count)


def pick(pair: tuple[str, str], lang: str) -> str:
    return pair[1] if lang == "en" else pair[0]


def language(header: str | None, default: str = "tr") -> str:
    """First supported language by quality value."""
    best = (0.0, default)
    for part in (header or "").split(","):
        tag, _, params = part.strip().partition(";")
        code = tag.split("-")[0].casefold()
        try:
            quality = float(params.strip().removeprefix("q=") or 1)
        except ValueError:
            continue
        if code in ("tr", "en") and quality > best[0]:
            best = (quality, code)
    return best[1]
