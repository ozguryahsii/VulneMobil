# VulneMobil · iPhone ve macOS

Kullandığın ürünlerin güvenlik açıklarını, önceliklerini ve doğrulanmış çözümlerini takip et. Genel akış misafirlere açık. Kişisel uyarılar için hesap gerekir, envanter isteğe bağlıdır.

## Hemen dene

| Cihaz | Komut | Ayrıntı |
|---|---|---|
| Mac | `scripts/mac.sh` | [Mac belgesi](docs/MAC.md). Sunucu uygulamanın içinde çalışır, gerçek CVE kayıtlarını indirir |
| iPhone ve Mac birlikte | `scripts/ios-xcode.sh` | [iPhone belgesi](docs/IPHONE.md). Kabloyla bağlı telefona kurar, telefon Mac'teki sunucuya bağlanır |

**Deneme sürümü.** Seçilmiş bir sunucu yok, Apple ve Google girişi ile APNs gerçek hesaplarla denenmedi. Demo kipi kurgusal verilerle çalışır. Gerçek envanter veya gizli anahtar girmeyin.

[Claude devir belgesi](docs/CLAUDE_HANDOFF.md) · [Test sonuçları](docs/TEST_REPORT.md) · [Sunucu](backend/README.md) · [Sunucu teslim raporu](docs/BACKEND_RETURN.md) · [API 1.11.0](contracts/openapi.yaml) · [Mac kurulum notları](docs/MAC.md) · [İş akışları](https://github.com/ozguryahsii/VulneMobil/actions)

![Masaüstü demo karşılama ekranı](docs/screens/welcome.png)

## Mac

Node 24 ile depo kökünden çalıştırın.

```sh
cd apps/macos
npm ci
npm start
```

Varsayılan kip yerel demodur. Uygulama paketi oluşturmak için `npm run package` kullanın. [Mac belgesinde](docs/MAC.md) Intel ve Apple Silicon seçenekleri, API kipi, test ve imzalama bilgileri yer alır.

## iPhone

Expo SDK 54, React Native, Expo Router, TypeScript. Node 24 ile apps/mobile içinde çalıştırın.

```sh
npm ci
npm run format
npm run check
npm run test:ios
npx expo export --platform ios
```

Mac ve Xcode üzerinde geliştirme istemcisini oluşturmak için aynı dizinde `npx expo run:ios` çalıştırın. Sonraki oturumlarda `npm start` kullanın. Google yerel modülü nedeniyle Expo Go kullanmayın. Cihaz için Apple imzalama ve uygulama kimliği ayarlarını doğrulayın. com.vulnemobil.app geçici seçimdir.

Varsayılan geliştirme kipi mock. Demo hesabını seçin, envanteri atlayın ve ilk kayıtta Kullanıyorum düğmesine dokunun. Yeniden açıp Demo olayları bölümünden yeni CVE yayımlayın. 4.2.1 ve internet erişimini kaydedin. Çözüm takibini açın, yamayı iki kez yayımlayın ve Uyarılar sekmesindeki tek yama kaydını açın. Envanterden 4.2.4 sürümüne geçin. İkinci bir kurulum ekleyip kaldırın. Hesap sekmesinden diğer kullanıcıyı deneyin. Veriler yalnızca bu cihazda, hesap başına ayrı yerel depoda tutulur. Gerçek veri girmeyin.

API denemesi için kökteki .env.example dosyasını apps/mobile/.env olarak kopyalayın. EXPO_PUBLIC_MODE değerini api yapın, HTTPS kök adresini /v1 olmadan girin. Google ile giriş için iOS istemci kimliğini girin, ters URL şeması gerekmez. Yerel yapılandırma değişince yeniden derleyin. EXPO_PUBLIC alanlarına gizli bilgi koymayın. API kipinde oturum, akış, arama ve filtreler, katalog, kurulumlar, favoriler, takipler, bulgular, bildirim kutusu, tercihler ve cihaz kaydı sunucuya bağlanır. Gerçek sunucu henüz doğrulanmadı. Kişisel sıralama için sunucu sayfalama öncesinde sort=personal uygulamalıdır.

## iOS kabul denemesi

Mac üzerinde Xcode, iOS simülatörü, Node 24 ve Maestro CLI gerekir. apps/mobile içinde npm ci ve npx expo run:ios çalıştırın. Metro açık kalsın. Temiz bir simülatörde Türkçe demo giriş ekranına gelince ikinci terminalde depo kökünden şu komutu çalıştırın.

```sh
maestro test .maestro/ios-demo.yaml
```

Senaryo beş ekran görüntüsü almayı dener. Otomasyon henüz simülatörde çalıştırılmadı. Cihazda yeniden açılış, hesap geçişi, dil, izin ve erişilebilirlik için docs/TEST_REPORT.md listesini ayrıca izleyin. Demo saatini Demo olayları bölümünde bir saat ilerletebilirsiniz. Gerçek APNs kullanılmaz.

Sözleşme değişiminde apps/mobile içinde npm run generate ile tipleri yenileyin. Kalan işleri docs/TEST_REPORT.md içinde izleyin.

## Misafir ve genel bildirim denemesi

Karşılamada Misafir olarak göz at ile kayıtları açın ve arayın. Kişiselleştirmek için giriş yap ile giriş ekranına dönün. Yeni demo hesabında envanteri atlayın. Hesap sekmesinde CVSS bildirimleri için 9,4 yazıp açın. Demo olaylarından yeni CVE yayımlayın. Uyarılar sekmesinde tek genel kayıt görünür. Başa alıp 9,5 ile denediğinizde aynı 9,4 puanlı kayıt genel uyarı üretmez. Sürümsüz ürünü ekleyerek 9,4 eşiğiyle tekrar deneyin. Yalnız sürüm kontrolü görünmelidir. Demo teslimatı simüle eder. API kipinde iOS bildirim izni ayrıca Hesap sekmesinden açılır.

## Aktif istismar bildirimi

Demo hesabında envanteri atlayın. Hesap sekmesinden Aktif istismar bildirimleri seçeneğini açın. CVSS uyarılarını kapalı bırakın. Demo olaylarından yeni CVE yayımlayıp Bilinen istismar seçeneğini açın. Uyarılar bölümünde tek doğrulama kaydı görünür. Gerçek kaynak doğrulaması ve APNs teslimatı sunucu entegrasyonunda sınanacaktır.

## AnyAny ile birlikte kullanım

AnyAny taramada bulduğu ürünü `vulnemobil://incele` bağlantısıyla burada açar. Uygulama o sürümün bilinen açıklarını listeler, kendiliğinden envantere eklemez ve takip başlatmaz. Bağlantıda yalnız ürün bilgisi bulunur. [Bağlantı biçimi ve ortak ürün listesi](docs/ANYANY.md).

Simülatörde denemek için:

```sh
xcrun simctl openurl booted "vulnemobil://incele?v=1&urun=nginx&surum=1.18.0&kaynak=anyany"
```

Mac'te, paketlenmiş uygulamayla:

```sh
open "vulnemobil://incele?v=1&urun=openssh&surum=9.6p1&dagitim=ubuntu"
```

## macOS üzerinde otomatik kabul

GitHub Actions içindeki iPhone demo iş akışı elle başlatılır. Ayrı, geçici bir kaynak kopyasında yalnız simülatör için örnek veriyi etkinleştirir. İmzasız yerel derlemeyi kurar ve Maestro ile ürün ekleme, yeniden açılış, sürüm kontrolü, öncelik değişikliği ve yama uyarısını sınar. Test raporu ve ekran görüntüleri iphone-demo çıktısında yedi gün saklanır. Çalışma süresi macOS kotası kullanır. Bu iş akışı App Store paketi üretmez.

## Çevrimdışı kullanım

API kipinde misafir akışının son başarılı, aramasız ilk sayfasından en fazla 30 genel kayıt dil ve API adresine göre saklanır. Hesap bağlantısı kurulamazsa Genel akışı görüntüle düğmesi bu ekrana geçer. Bağlantı hatasında son kayıt zamanı görünür. Kişisel eşleşmeler ve aramalar bu önbelleğe yazılmaz.
