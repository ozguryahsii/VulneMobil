# VulneMobil · Mac

## Deneme sürümü: gerçek CVE kayıtları, kendi Mac'inde çalışan sunucu

iPhone'la birlikte kurmak için [tek komut](IPHONE.md#kurulum-ve-güncelleme) yeter. Yalnız Mac uygulaması için Homebrew veya Node 22 gerekir. Proje klasöründe çalıştır:

```sh
scripts/mac.sh
```

Uygulama derlenir, `~/Applications/VulneMobil Deneme.app` olarak kurulur ve açılır. Sunucu ve veritabanı uygulamanın içindedir, uygulamayla birlikte açılır ve kapanır. İnternete açılmaz, başka bir yere kurulum yapmaz.

1. İlk açılışta son üç günün CVE kayıtları ile CISA'nın aktif istismar listesi iner. Yaklaşık bir dakika sonra **Ara** veya **Yenile** ile akış dolar. Ardından 1999'dan bugüne bütün eski kayıtlar arka planda yüklenir. Bu bir kez olur, 710 MB indirir ve uygulama açıkken yaklaşık yarım saat sürer. Uygulamayı kapatırsan sonraki açılışta kaldığı yerden devam eder. İlerlemeyi **Deneme** menüsünde görürsün. Bitmeden eklediğin ürünün eski açıkları sonradan kendiliğinden gelir, bunlar için bildirim gelmez. Yükleme sırasında 5 GB boş alan gerekir, bitince yaklaşık 1,5 GB kalır.
2. **Test hesabı A** ve **B** ile gir. İkisinin envanteri, uyarıları ve tercihleri ayrıdır. Apple ve Google ile giriş için aşağıdaki ayarı bir kez yap.
3. Hesap sekmesinden **Bildirimleri aç**'ı seç.
4. Envanter'de **Örnek** ürününü arayıp ekle, sürümünü `4.2.1` yap. Üst menüdeki **Deneme** ile olayları sırayla dene:

| Deneme menüsü | Ne görmelisin |
|---|---|
| Kurgusal CVE yayımla | Birkaç saniye içinde bildirim, Uyarılar'da tek kayıt |
| Üretici yama yayımladı | Kaydın çözümü 4.2.4 olur, tek bir yama uyarısı gelir |
| Aktif istismar doğrulandı | Öncelik Yüksek iken Acil olur ve ayrı bir uyarı gelir |
| Kaynaklar çelişiyor, Kaynağa ulaşılamıyor, Kayıt geri çekildi | Kayıt ayrıntısındaki durum değişir |
| Kurgusal kayıtları başa al | Senaryo baştan başlar |

Olaydan sonra açık ekranı **Yenile** ile güncelle.

### Apple ve Google ile giriş

Apple ekibi Xcode'daki hesabından kendiliğinden bulunur. Google için proje klasöründeki `.env` dosyasına ilk satırı yaz, sonra `scripts/ios-xcode.sh` komutunu yeniden çalıştır. İkinci satır yalnız başka bir Apple ekibi kullanmak istersen gerekir. Bu iki değer gizli değildir, yine de `.env` GitHub'a gönderilmez.

```sh
EXPO_PUBLIC_GOOGLE_IOS_ID=123-abc.apps.googleusercontent.com
VM_APPLE_TEAM_ID=ABCDE12345
```

- **Apple ekip kimliği:** [developer.apple.com/account](https://developer.apple.com/account) sayfasındaki **Membership details** bölümünde, 10 karakter. Aynı hesapla **Xcode > Settings > Accounts** içinde giriş yapmış olmalısın. İmzalama sırasında macOS anahtar için sorarsa **Her Zaman İzin Ver**'i seç.
- **Google kimliği:** [Google Cloud Console](https://console.cloud.google.com/auth/clients) içinde **Create client**, tür **iOS**, bundle ID `com.vulnemobil.deneme`. İlk açılışta **Get started** çıkarsa uygulama adını ve e-postanı gir, **External** seç. Mac ve iPhone aynı kimliği kullanır.

Aynı Apple veya Google hesabıyla Mac'te ve iPhone'da girince aynı envanteri görürsün. Kimlik doğrulaması ve veriler Mac'indeki sunucuda kalır.

### iPhone'u bağlama

**Deneme > iPhone erişimi**'ni işaretle. Açılan pencerede Mac'in adresi ve eşleştirme kodu yazar. iPhone uygulamasında bu ikisini gir ([iPhone kurulumu](IPHONE.md)). Mac uygulaması açık kalmalı ve iki cihaz aynı Wi-Fi ağında olmalı. macOS gelen bağlantılar için sorarsa izin ver. İşareti kaldırınca ya da uygulama kapanınca erişim biter.

### Sorun olursa

- **Deneme > Sunucu kayıtlarını aç** sunucunun kaydını gösterir. Kayıtta anahtar veya envanter bulunmaz.
- Her şeyi silmek için uygulamayı kapat ve `~/Library/Application Support/VulneMobil` klasörünü sil.
- Yeniden derledikten sonra macOS, Anahtar Zinciri için bir kez izin isteyebilir. Uygulama noter onaylı olmadığından bu beklenen bir sorudur.
- GitHub Actions'tan indirilen zip'i Gatekeeper engelleyebilir. `scripts/mac.sh` ile derlenen uygulamada bu sorun olmaz.

## Örnek verili demo

Geliştirme uygulaması `npm start` ile açıldığında **Misafir olarak göz at** ile genel kayıtları ve ayrıntıları inceleyebilirsin. **Demo hesabıyla dene** seçeneği kişisel ekranları sentetik verilerle açar. Demo hesabı ve ayarlar aynı bilgisayardaki uygulama profiline kaydedilir. Gerçek veri girmeyin.

- ⌘1, ⌘2, ⌘3 ve ⌘4 ile Akış, Envanter, Uyarılar ve Hesap arasında geçiş yapın.
- ⌘F ekrandaki ilk arama veya giriş alanına odaklanır.
- Hesap sekmesinden dili, görünümü ve bildirimleri yönetin. CVSS eşiği ve doğrulanmış aktif istismar uyarıları birbirinden bağımsızdır.

![Demo risk ayrıntıları](screens/urgent.png)

## Derleme

Node 24 ve npm ile apps/macos dizininde çalışın. npm ci sonrasında npm start uygulamayı açar. Yerel uygulama kabuğu Electron, arayüz React tabanlıdır. Masaüstü istemcisi ortak bileşenleri doğrudan apps/mobile dizininden derler. İki dizini ayrı ayrı taşımayın.

```sh
npm ci
npm start
VM_ARCH=arm64 npm run package
VM_ARCH=x64 npm run package
```

arm64 Apple Silicon, x64 Intel işlemciler içindir. Paketler out/VulneMobil-darwin-*/VulneMobil.app altında oluşur. macOS üzerindeki GitHub iş akışı yerel bir test imzası ekler, codesign ile doğrular ve paketlenmiş uygulamada otomatik test çalıştırır. Yerel imza Developer ID değildir. Noter onayı olmadığından Gatekeeper indirilen uygulamanın açılmasını engelleyebilir. Sistem korumalarını kapatmayın. Geliştirme için kaynak koddan çalıştırma seçeneği mevcuttur.

## Gerçek API bağlantısı

VM_API_URL verilmezse demo oluşturulur. Gerçek sunucu için bu değişkene /v1 içermeyen HTTPS kök adresi verin. Örnek alan adı yalnız derlemeyi denemek içindir.

```sh
VM_API_URL=https://example.invalid npm run build
```

API derlemesi sentetik CVE kimliği içerirse durur. Tarayıcı onayı ve Mac bildirim işlemleri için API 1.5.0 gereklidir. Mac uygulaması açıkken sunucudan teslim edilebilir uyarılar alınır. Pencere kapalıyken arka planda çalışan bir bildirim servisi bulunmaz. Oturum anahtarı macOS Keychain üzerinden korunur. Yerel demo kimliği ve herkese açık akış için kalıcı tarayıcı deposu kullanılır.

## Testler

Arayüz testi için Chromium veya Google Chrome gerekir. CHROMIUM değişkenine çalıştırılabilir dosya yolunu verin. Test yalnız yerel geçici HTTP sunucusunu kullanır.

```sh
CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm test
```

Mac desktop iş akışının doğruladığı adımlar .github/workflows/mac.yml içinde, gerçek pencere testi native.mjs içinde bulunur. Ekran görüntülerini içeren arayüz testleri smoke.mjs içindedir. Chromium görüntüleri gerçek macOS penceresinin kanıtı değildir.
