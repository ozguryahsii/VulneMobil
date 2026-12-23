# iPhone'a deneme sürümü kurma

Gerekenler: Xcode kurulu bir Mac, iPhone, kablo ve ücretli Apple geliştirici hesabı. Ücretsiz hesap için aşağıdaki **Seçenekler**e bak.

## Kurulum

1. Terminal'de proje klasöründe çalıştır:

   ```sh
   scripts/iphone.sh
   ```

   Eksik bir araç varsa komut adını ve kurma yolunu yazar. Bittiğinde Xcode kendiliğinden açılır.
2. iPhone'u kabloyla bağla, telefonda **Bu Bilgisayara Güven**'e dokun.
3. Xcode'da soldan **VulneMobil**'i, ardından **Signing & Capabilities** sekmesini aç. **Team** alanında ücretli takımını seç, **Personal Team** yazanı değil. Hesap yoksa **Add an Account** ile ekle.
4. Üstteki cihaz listesinden iPhone'unu seç ve ▶ düğmesine bas. İlk derleme uzun sürer.

İlk kurulumda telefon iki izin isteyebilir:

- **Geliştirici Modu:** Ayarlar > Gizlilik ve Güvenlik > Geliştirici Modu. Aç, telefon yeniden başlasın, ▶ düğmesine tekrar bas.
- **Güvenilmeyen Geliştirici:** Ayarlar > Genel > VPN ve Aygıt Yönetimi. Apple hesabına dokun ve güven.

Kurulumdan sonra kabloyu çıkarabilirsin.

## Mac'teki sunucuya bağlanma

1. Mac uygulamasını `scripts/mac.sh` ile kur ve aç. Uygulama açık kaldığı sürece sunucu çalışır.
2. Mac uygulamasının menüsünde **Deneme > iPhone erişimi**'ni işaretle. Ekranda bir adres ve bir eşleştirme kodu görünür.
3. iPhone ve Mac aynı Wi-Fi ağında olsun. iPhone uygulamasına adresi ve kodu yaz, **Test hesabı A ile gir**'e dokun. Yerel ağ izni sorulursa izin ver.

Kendi Apple veya Google hesabınla girmek için yalnız adresi yaz, kod gerekmez. Mac uygulaması da güncel olmalı. Eski sürümün sunucusu gerçek hesapları kabul etmez.

Deneme sürümünde bildirimler yalnız iPhone uygulaması açıkken görünür.

## Apple ile giriş

Ek ayar gerekmez. Ücretli takımı seçince Xcode uygulama kimliğini ve yetkiyi kendisi kaydeder.

## Google ile giriş

Bir kez Google'dan istemci kimliği almak gerekir. Bu kimlik gizli değildir ve istemci parolası yoktur.

1. [Google Auth Platform](https://console.developers.google.com/auth/clients)'u aç, bir proje seç veya oluştur. İlk kez açıyorsan **Get started** ile uygulama adını (`VulneMobil`), e-postanı ve **External** seçeneğini gir.
2. **Clients > Create client** de. Application type: **iOS**. Bundle ID: `com.vulnemobil.deneme`. Diğer alanları boş bırak, **Create**'e bas.
3. Verilen **Client ID**'yi kopyala. Proje klasöründe `BURAYA` yerine yazarak çalıştır:

   ```sh
   echo 'EXPO_PUBLIC_GOOGLE_IOS_ID=BURAYA' >> .env
   ```

4. `scripts/mac.sh` ve `scripts/iphone.sh` komutlarını yeniden çalıştır. Google düğmesi görünür.

`VM_BUNDLE_ID` kullanıyorsan 2. adımda o kimliği yaz.

## Seçenekler

| Komut | Sonuç |
|---|---|
| `scripts/iphone.sh` | Mac'inde çalışan VulneMobil sunucusuna bağlanır. Telefon ve Mac aynı Wi-Fi ağında olmalı |
| `scripts/iphone.sh --demo` | Yalnız örnek veri. Sunucu gerekmez |
| `VM_PAID_TEAM=0 scripts/iphone.sh` | Ücretsiz Apple hesabı için. Apple ile giriş ve anlık bildirim yetkilerini çıkarır |
| `.env` içinde `VM_BUNDLE_ID=com.adin.vulnemobil` | Xcode uygulama kimliği kullanılamıyor derse başka bir kimlik verir. Mac ve iPhone aynı satırı okur |
| `.env` içinde `VM_APPLE_TEAM_ID=ABCDE12345` | Takımı Xcode'da önceden seçer |

Ücretsiz hesapla kurulan uygulama 7 gün sonra açılmaz. Telefonu bağlayıp Xcode'da ▶ düğmesine basmak süreyi yeniler. Ücretsiz hesap Apple ile girişi ve sunucudan gelen anlık bildirimleri imzalayamaz.
