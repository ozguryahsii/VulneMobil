# iPhone ve macOS doğrulama raporu

> Bu rapor sunucudan önceki istemci durumunu anlatır. Sunucu, Mac deneme sürümü ve güncel açık noktalar için [sunucu teslim raporuna](BACKEND_RETURN.md) bakın. Apple Silicon üzerinde açılış artık doğrulandı.

**Backend geliştirmesi paralel başlayabilir. Canlı sürüm kabulü bekliyor.** Linux üzerinde Node 24.22.3, Expo SDK 54 kullanıldı. Demo senaryosu kurgusal bir ürün ve iki sentetik kayıttan oluşuyor. Gerçek cihaz veya canlı veri kullanılmadı.

| Kontrol | Sonuç | Kanıt ve sınırlar |
|---|---|---|
| Temiz kopyada npm ci --no-fund --no-audit ve npm run format | Geçti | Bağımlılıklar baştan kuruldu ve Prettier geçti |
| npm run check | Geçti | TypeScript, 38 test, OpenAPI tiplerinin güncelliği |
| Kararlar ve sınırlar | Geçti | 11 örnek, platform, çelişki, eksik skor, 4.2.0 dahil ve 4.2.4 hariç |
| Sözleşme örnekleri | Geçti | 40 işlemde JSON istek ve yanıt örnekleri AJV ile doğrulandı. Sunucu testi değildir |
| Tekilleştirme ve kayıt | Geçti | Bellekte JSON dönüşü, öncelik yükselişi, tek yama, sürümün değişmemesi, kaldırma |
| Senaryolar | Geçti | Kaynak durumlarının şeması, kişisel sıralama, susturma, erteleme, çoklu kurulum, tercih ve sessiz saat kararları |
| HTTP ve kimlik | Geçti | Sahte yanıtlarla 401, 403, 404, 409, 422, 429, 500, iptal, eşzamanlı yenileme ve istek anahtarının korunması ve silmeden önce yeniden kimlik doğrulama |
| npx expo export --platform ios ve --dev | Geçti | Üretim ve geliştirme paketleri üretildi. CVE-2099- yalnız geliştirme paketinde bulundu |
| npx expo prebuild --platform ios --no-install | Geçti | Temiz kopyada Xcode proje dosyaları üretildi |
| Xcode derlemesi ve Maestro | Geçti | GitHub Actions üzerinde iPhone 16 Pro simülatörü. [Örnek veri](https://github.com/ozguryahsii/VulneMobil/actions/runs/51180396278) ve [yerel sunucu](https://github.com/ozguryahsii/VulneMobil/actions/runs/51201828691) senaryoları. Fiziksel cihaz denenmedi |
| İlk kullanım ve kalıcılık | Kısmen geçti | [Simülatör](https://github.com/ozguryahsii/VulneMobil/actions/runs/51236960812), yerel sunucuyla: ürün ekleme, sürüm girme, kapatıp açma, ikinci hesapta ilkinin verisinin görünmemesi, hesap silme. Çift dokunma ve İngilizce kullanım fiziksel cihazda denenmedi |
| İzin ve erişilebilirlik | Kısmen geçti | Aynı çalışmada küçük iPhone ve büyük yazı, bildirim izninin reddi, izin reddedilmişken Ayarlar'a geçiş ve kullanıma devam. Metin renklerinin kontrastı hesaplandı, en düşüğü 6,2:1. VoiceOver ile elle deneme ve bildirimden dönüş yapılmadı |
| Sağlayıcılar, sunucu ve APNs | Entegrasyon bekliyor | M4 sırasında iki hesap, erişim sınırları, çıkış, silme, yeniden giriş, teslimat ve yeniden denemeler |

## Misafir ve envantersiz bildirimler

Geçti — Taklit istekle misafir yolunun oturumu okumadığı ve Authorization başlığı göndermediği doğrulandı. Genel yanıt şeması kişisel eşleşmelere izin vermiyor. Ondalık eşikler, puansız kayıtlar, envantersiz tercih, kritik sürüm doğrulaması ve çakışan kurallar için tek olay kontrolleri geçti. Canlı sunucuda aynı kontroller ve gerçek APNs teslimatı entegrasyon bekliyor.

## Yayından önce doğrulanacak noktalar

iPhone simülatöründen ve fiziksel cihazdan alınacak kanıtlar ayrı izlenir. assets/README.md mevcut görsellerin yeniden üretildiğini belirtiyor. Tasarımların onayı teyit edilmedi. Google girişi nonce ve PKCE ile yazıldı, gerçek hesapla denenmedi. Hesap silmedeki yeniden doğrulama test hesabıyla geçti. Çevrimdışı kalıcı önbellek yalnızca genel kayıtları kapsar. Sunucudan gelen teknik açıklamaların çevirisi entegrasyonda doğrulanacak. Uygulamada görünen gizlilik metni geliştirme amaçlıdır. Gerçek sunucu ve sağlayıcı bilgileri kullanılmadı.

Taslak devir arşivi ayrı bir dizine açıldı. İçindeki sözleşme ve örnekler mobil test koduyla tekrar kontrol edildi. 38 test ve üretilen tip denetimi geçti.

Aktif istismar tercihleri — Geçti. Demo üzerinde boş envanter, kapalı veya yüksek CVSS eşiği, özet ve kapalı mod, tercih sonrası geçmiş olaylar, tekrar ve çakışan uyarılar sınandı. Canlı kaynak ve APNs doğrulaması entegrasyon bekliyor.

Genel akış önbelleği — Geçti. Beklenmeyen hesap alanları ve sayfalama imleci saklanmadı. Kişisel eşleşme veya bozuk JSON içeren önbellek reddedildi. iPhone demo iş akışı hazırlandı. Xcode ve Maestro sonuçları yukarıdaki tabloda.

## İki istemci için güncelleme

[704936f denetimleri](https://github.com/ozguryahsii/VulneMobil/actions/runs/51162456152) geçti. 38 sözleşme ve davranış testi, üç iOS bileşen testi ve üç masaüstü arayüz testi geçti. İzin ve depolama iOS bileşen testlerinde taklit edildi. Çift dokunma, yeniden yükleme, tek yama, geri alma, izin reddi ve İngilizce misafir araması bu düzeyde sınandı.

[Intel macOS üzerinde paket testi](https://github.com/ozguryahsii/VulneMobil/actions/runs/51162456148) geçti. GitHub çalıştırıcısında uygulama derlendi, yerel imzası doğrulandı, açıldı. Ürün kaydı, yeniden yükleme, ikinci CVE ve sürüm kontrolü doğrulandı. Apple Silicon üzerinde açılış ayrıca doğrulanmalıdır. Apple Developer ID ve noter onayı yok.

iPhone simülatör sonuçları yukarıdaki tabloda.
