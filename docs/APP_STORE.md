# App Store'a gönderme

Sıra önemli. Önce TestFlight ile kendi telefonunda denersin, sonra incelemeye gönderirsin. Betikler hiçbir şeyi yayımlamaz.

## 1. Derle ve yükle

Mac'te:

```sh
cd ~/VulneMobil-deneme && git pull && ./scripts/iphone.sh --store
```

Betik ücretli Apple ekibini bulur, `com.vulnemobil.app` kimliğini Apple'a kaydeder ve uygulamayı imzalar. Sonra durur ve App Store Connect kaydını ister:

[App Store Connect > Apps](https://appstoreconnect.apple.com/apps) > **+** > **New App**. Platform iOS, ad VulneMobil, ana dil Turkish, Bundle ID `com.vulnemobil.app`, SKU `vulnemobil`, Full Access. Kaydı oluşturunca Terminal'de Enter'a bas.

Uygulama kimliği ilk yüklemeden sonra değişmez. Deneme sürümünün kimliği ayrıdır, ikisi telefonda yan yana durur.

## 2. Apple anahtarını sunucuya ver

Bu anahtar olmadan uygulama kapalıyken bildirim gelmez ve hesap silinince Apple'daki erişim kaldırılmaz.

1. [Apple Developer > Keys](https://developer.apple.com/account/resources/authkeys/list) > **+**. Ad: `VulneMobil`.
2. **Apple Push Notifications service (APNs)** kutusunu işaretle. Configure sorarsa ortam olarak **Sandbox & Production** seç.
3. **Sign in with Apple** kutusunu işaretle, **Configure** ile `com.vulnemobil.app` kimliğini seç.
4. **Continue**, **Register**, **Download**. Dosya bir kez iner, yedeğini güvenli bir yerde sakla. Kimseye gönderme.
5. Mac'te:

```sh
cd ~/VulneMobil-deneme && ./scripts/server-key.sh ~/Downloads/AuthKey_*.p8
```

Betik sunucuyu günceller, anahtarı yalnız sunucu programının okuyabileceği şekilde koyar ve Apple'a sorarak dener. Sonunda `✓ Apple anahtarı çalışıyor` yazmalı.

## 3. TestFlight

App Store Connect > VulneMobil > **TestFlight** > **Internal Testing** > **+** ile bir grup aç, kendini ekle. İç test Apple incelemesi istemez. Telefona [TestFlight](https://apps.apple.com/app/testflight/id899247664) kur ve dene:

- [ ] Misafir akışı, Apple ile giriş, ürün ekleme
- [ ] Hesap > Bildirimleri aç, uygulamayı kapat, yeni bir uyarıda bildirim geliyor
- [ ] Hesap > Hesabımı sil

## 4. Mağaza sayfası

| Alan | Türkçe | İngilizce |
|---|---|---|
| Ad | VulneMobil | VulneMobil |
| Alt başlık | Güvenlik açığı takibi | Vulnerability tracking |
| Anahtar kelimeler | `cve,siber güvenlik,zafiyet,yama,cvss,kev,envanter,exploit,güncelleme,uyarı,sistem yöneticisi` | `cve,security,patch,cvss,kev,inventory,exploit,sysadmin,infosec,alerts,update,epss` |
| Destek URL | `https://SUNUCU/legal/support` | aynı |
| Gizlilik URL | `https://SUNUCU/legal/privacy` | aynı |

Ekran görüntüleri 1320 × 2868, App Store Connect'te **iPhone 6.9"** alanına yüklenir, küçük ekranlara Apple uyarlar. Yenisi GitHub Actions > iPhone demo > flavor `store` ile çekilir.

Kategori: Utilities, ikinci Developer Tools. Fiyat: ücretsiz.

**Açıklama**

> Kullandığın ürünlerdeki güvenlik açıklarını takip et.
>
> VulneMobil herkese açık CVE kayıtlarını envanterindeki ürün ve sürümlerle karşılaştırır, seni etkileyebilecekleri öne çıkarır.
>
> • Envanter: Ürününü ve sürümünü seç. 370'ten fazla yaygın ürün için yayımlanmış sürümler listeden gelir.
> • Kişisel akış: Seni etkileyenler, etkileyebilecekler ve bütün açıklar. Yayın tarihine, CVSS puanına veya önceliğe göre sırala.
> • Aktif istismar: CISA KEV listesindeki veya üreticinin doğruladığı açıkları ayrı gör.
> • Giderme planı: Kaç ortamda giderdiğini işaretle, ilerlemeni izle.
> • Bildirimler: Yalnız acil olanlar, günlük özet veya seçtiğin CVSS puanının üstü. Sessiz saatler ayarlanabilir.
>
> Hesap açmadan misafir olarak göz atabilirsin. Reklam ve izleme yok.
>
> Kayıtlar CVE Programı, CISA KEV, FIRST EPSS ve NVD'den gelir, açıklamaların çoğu İngilizcedir. Kaynaklar geç veya eksik olabilir. Güncellemeden önce üreticinin duyurusunu kontrol et. VulneMobil bu kurumlarla bağlantılı değildir. This product uses the NVD API but is not endorsed or certified by the NVD.

**Description**

> Track vulnerabilities in the products you use.
>
> VulneMobil compares public CVE records with the products and versions in your inventory and brings forward the ones that may affect you.
>
> • Inventory: pick your product and version. Released versions of more than 370 common products come from a list.
> • Personal feed: what affects you, what may affect you, and everything else. Sort by date, CVSS score or priority.
> • Active exploitation: see vulnerabilities listed in CISA KEV or confirmed by the vendor.
> • Fix plan: mark how many environments are done and follow your progress.
> • Notifications: urgent only, a daily digest, or everything above the CVSS score you choose. Quiet hours included.
>
> Browse as a guest without an account. No ads, no tracking.
>
> Records come from the CVE Program, CISA KEV, FIRST EPSS and NVD. Sources can be late or incomplete, so check the vendor's notice before you update. VulneMobil is not affiliated with these organisations. This product uses the NVD API but is not endorsed or certified by the NVD.

## 5. App Privacy yanıtları

**Do you collect data?** Yes. Hepsi için: amaç **App Functionality**, kullanıcıya bağlı **Yes**, izleme **No**.

| Veri türü | Neden |
|---|---|
| Identifiers > User ID | Apple'ın verdiği hesap kimliği |
| Identifiers > Device ID | Bildirim adresi |
| User Content > Other User Content | Envanter, notlar, giderme planları |

Ad, e-posta, konum, kullanım verisi ve tanılama toplanmaz.

## 6. Diğer yanıtlar

- **Age Rating:** bütün içerik sorularına None, özellik sorularına (sınırsız web erişimi, mesajlaşma, kullanıcı içeriği paylaşımı, reklam) No.
- **Content Rights:** üçüncü taraf içeriği var, kullanma hakkın var. Kayıtlar kaynaklarının izin verdiği herkese açık verilerdir.
- **Export Compliance:** sorulmaz, yanıt uygulamanın içinde. Yalnız iOS'un standart şifrelemesi kullanılır.
- **EU trader status:** Apple ilk gönderimde sorar, karar senindir. Trader seçersen adresin, telefonun ve e-postan AB mağazasında herkese görünür ve Apple belge ister. Ticari amacı olmayan ücretsiz uygulamalar genellikle trader değildir, emin değilsen bir uzmana sor.

**Notes for Review**

> VulneMobil helps administrators track public vulnerability records (CVE) for software they run. It contains no exploit code and scans nothing.
> No demo account is needed: tap "Misafir olarak göz at" (Browse as guest), or sign in with any Apple Account. "Türkçe / English" on the first screen switches the language.
> To see matching: Inventory > search "PHP" > "I use this" > pick a version such as 8.2.12. Matches appear in Feed > My products.
> Account deletion: Account > Delete my account.
> Notifications arrive only when a new record matches, so none may appear during review.

## 7. İncelemeye gönder

Sürüm sayfasında yapıyı seç, **Version Release** için **Manually release this version** işaretle, **Add for Review** ve **Submit**. Onaydan sonra da yayını sen başlatırsın.

## Sonraki sürümler

`apps/mobile/app.config.js` içindeki `version` artırılır ve 1. adımdaki komut yeniden çalıştırılır. Yapı numarasını betik verir.
