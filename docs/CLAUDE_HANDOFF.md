# VulneMobil · iPhone ve macOS devir belgesi

[GitHub deposu](https://github.com/ozguryahsii/VulneMobil) · [API sözleşmesi](https://github.com/ozguryahsii/VulneMobil/blob/main/contracts/openapi.yaml) · [Test raporu](https://github.com/ozguryahsii/VulneMobil/blob/main/docs/TEST_REPORT.md)

> **Güncel durum (23 Aralık 2026):** Proje Codex'e geri dönmeyecek, tamamını Claude yürütüyor. Bu belge ilk devir anını anlatır. Güncel durum ve açık noktalar [sunucu teslim raporunda](BACKEND_RETURN.md), API sürümü 1.6.0.

## Teslim kapsamı

İki istemcinin geliştirme sürümleri aynı main dalında. Backend için yerel geliştirme başlayabilir. Bu belge bir görevi başlatmaz. Sunucu bağlantısı, canlı veri, Apple dağıtım imzası ve sağlayıcı kabulleri tamamlanmadan uygulamayı son kullanıcılara dağıtma.

| Konum | İçerik |
|---|---|
| apps/mobile | Expo SDK 54, iPhone arayüzü, ortak API istemcisi ve karar testleri |
| apps/macos | Electron uygulaması, masaüstü kontrolleri, güvenli oturum saklama ve tarayıcıyla giriş |
| contracts | OpenAPI 3.1, 40 işlem, JSON örnekleri ve karar kuralları |
| docs/screens | Chromium üzerinde masaüstü arayüzünün test görüntüleri |
| .maestro ve .github/workflows | Simülatör senaryosu, Mac paket testi ve sürekli entegrasyon |
| CLAUDE.md ve .claude/commands/vulnemobil.md | Claude proje girişi ve isteğe bağlı Claude Code komutu |

## Kullanıcı kararları

- Genel akış, arama ve ayrıntılar misafirlere açık. Hesapla kişiselleştirme yapılır. Envanter her zaman isteğe bağlıdır.
- Önce etkileyen kayıtlar, sonra doğrulama gerekenler ve genel kayıtlar gösterilir. Sadece takip etmek ürünün kullanıldığı anlamına gelmez.
- Varsayılan bildirimler acil ve yüksek riskler, açıkça takip edilen çözümler ve kritik kayıt başına bir sürüm doğrulamasıdır. Envantersiz CVSS eşiği ve doğrulanmış aktif istismar uyarıları ayrı ayrı açılabilir.
- İlk iki istemci iPhone ve macOS. Android, internet sitesi, ücretli üyelik ve sunucu dağıtımı bu teslim kapsamının dışındadır.

## İlk çalışma

Node 24 ile repo kökünde çalıştır.

```sh
cd apps/mobile
npm ci
npm run format
npm run check
npm run test:ios
npx expo export --platform ios
cd ../macos
npm ci
npm run build
```

Mac üzerinde Xcode ve CocoaPods ile apps/mobile içinde `npx expo run:ios` kullan. Expo Go yerel giriş modüllerini içermez. apps/macos içinde `npm start` yerel demoyu açar. `VM_API_URL=https://example.invalid npm run build` sadece API kipi derleme denemesidir. Gerçek bağlantı için test adresi gerekir. iPhone geliştirme istemcisinde EXPO_PUBLIC_MODE=api ile EXPO_PUBLIC_API_URL kullan. İki kök adrese de /v1 ekleme.

## Sunucu görevleri ve kabul

1. Önce kimlik ve veri modeli. Şema geçişlerini, tek kullanımlık challenge, token yenileme ve oturum iptalini uygula. Kullanıcı kimliğini doğrulanmış oturumdan al. Her kayıt için sahiplik denetimi yap. İki farklı hesapta okuma, yazma ve silmeyi sınayıp izin dışı erişimin engellendiğini raporla.
2. Katalog ve envanter. Tek ürün için farklı kurulumları ayrı tut. Sürümü bilinmeyen, çelişkili ya da desteklenmeyen biçimleri kesin etkilenme olarak sınıflandırma. Kurulum güncellenince ilgili bulguları tekrar değerlendir. Demo 4.2.0 dahil, 4.2.4 hariç kuralını yalnız sentetik üründe kullan.
3. Veri aktarımı. Resmî CVE ve üretici kaynaklarını, CISA KEV ve FIRST EPSS bilgilerini kaynağı ve güncelleme zamanı ile tut. Kullanıcı envanterini dış kaynaklara gönderme. Kaynak kesintisinde güncellik uyarısı ver. Geri çekilen kayıtları yeni bildirim kuyruğundan çıkar.
4. Bildirim kuyruğu. Yeniden teslim, aynı kaynağın tekrarı, birden fazla kurulum ve eşzamanlı kurallar tek olay üretmeli. Gönderim anında tercih ve bulgu durumunu yeniden denetle. Gerçek gönderimi yalnız ayrılmış test cihazında dene.
5. İki istemciyi aynı test hesabında doğrula. Sunucu seçilene kadar yerel ortamda kal. Test komutları ve doğrulanmış sonuçlarla docs/BACKEND_RETURN.template.md dosyasını docs/BACKEND_RETURN.md olarak doldur.

## Sözleşme kontrolü

apps/mobile içinde npm ci sonrasında, repo kökünden `node scripts/check-backend.cjs --self-test` komutuyla sunucusuz 14 örnek okuma denemesi çalışır. Hazır bir test sunucusunda VM_TEST_ORIGIN değişkenine HTTPS kök adresini veya yerel geliştirme kökünü ver ve komutu --self-test olmadan çalıştır. Varsayılan akış iki dilde misafir kayıtlarını denetler. VM_TEST_BEARER yalnızca izole test ortamında, kısa ömürlü test oturumundan sağlanırsa kişisel GET yanıtları da şemaya göre kontrol edilir. Bu yardımcı araç yazma, yetki sınırları, silme veya bildirim teslimi testlerinin yerini tutmaz.

## Mac bağlantısı

- POST /v1/auth/desktop/start sağlayıcı ve nonce alır. Kodun yalnız o istek için geçerli olduğu bir doğrulama adresi, kullanıcı kodu ve gizli cihaz kodu döndürür. Sistem tarayıcısı aynı HTTPS kökündeki /v1/auth/desktop/verify adresini açar. Kullanıcı kodu eşleştirmeden onay verme. GET durum değiştirmemeli.
- POST /v1/auth/desktop/poll üç saniye aralıkla, en fazla üç dakika çağrılır. Beklerken 204 döndür. Onay sonrası nonce ile ilişkili kimlik kanıtı tek sefer kullanılabilir. Sağlayıcı, issuer, audience, süre ve nonce bağını doğrula. Kanıtları loglama. İstemcinin normal giriş ve yeniden doğrulama yolları bu kanıtı kullanır.
- Mac oturumu Electron safeStorage ve macOS Keychain ile API köküne bağlı saklanır. Demo ve herkese açık akış farklı yerel kayıtlardadır. Mac uygulaması açıkken izinli bildirimleri GET /v1/desktop/notifications?since= üzerinden 30 saniyede bir alır. Uygulama kapalıyken bildirim teslimi uygulanmadı. Sunucu asOf zamanını ve yalnız teslim edilebilir alertIds listesini döndürür.
- iOS APNs üzerinden çalışır. Apple uygulama kimliği, yetkiler, test ortamı ve Google iOS istemci ayarları gerçek hesaplarla henüz doğrulanmadı. Google mobil istemcisi nonce parametresini SDK çağrısına iletmiyor. Canlı kullanımdan önce sağlayıcıya uygun doğrulanmış bağlama akışı kur. Sunucuda doğrulamayı gevşetme.

## Ortak oturum ve kaynaklar

OpenAPI 3.1, API 1.4.0, /v1. Hesap yalnız bearer oturumundan belirlenir. Apple ve Google kimlik belirteçleri sunucuda doğrulanmalı. Tek kullanımlık challenge, sağlayıcıya bağlı doğrulama, refresh rotasyonu ve logout iptali gereklidir. Google SDK akışında nonce bağlama henüz doğrulanmadı. Sunucu kabul kuralları kesinleşmeden canlı kullanım yapılmamalı.

APNs doğrudan cihaz tokenı, environment ve permission kullanır. Bildirim metni ürün adını ve CVE kodunu taşır, sürümü ve hesabı taşımaz; günlük özette uyarı sayısı ve en önemlisi yazar. Yük ayrıca opak alertId içerir. iPhone'da bildirime dokunmak Uyarılar sekmesini açar (kullanıcı kararı, 26 Aralık 2026). Çıkışta cihaz bağını sunucuda da kaldırın. Gerçek gönderim ve tekrar denemeler M4'te kontrol edilecek.

CVE kaydı, üretici bülteni, CISA KEV ve FIRST EPSS verilerini kaynak ve zaman bilgisiyle ayırın. Demo aralığı yalnız sentetik ürüne aittir. Liste sıralamasında eşitlikleri cveId ile çözün. Örnekler ve kararlar contracts altında. Açık konular için TEST_REPORT.md dosyasına bakın.

## Misafir ve bildirim kararları · 1.4.0

GET /v1/public/cves oturumsuz çalışır. Yalnız herkese açık alanları döndür. matches her zaman boş kalır. Başka kullanıcıya ait bilgi ve kişisel önbellek kullanma. Hesap ve bildirim işlemlerinde bearer zorunludur.

Preferences.generalMinCvss başlangıçta null. Kullanıcı 0,0 ile 10,0 arasında bir ondalık basamağa kadar eşik seçebilir. Yayınlanmış geçerli CVSS temel puanlarının en yükseği eşiğe eşit veya üstündeyse yeni kayıt için genel uyarı oluştur. Puansız kaydı sıfır sayma. Sonradan ilk kez puan alıp eşiğe ulaşanları bir kez değerlendir. Geri çekilenleri ve tercih kaydından önceki geçmişi topluca gönderme. Boş envanter bu akışı durdurmaz.

Preferences.verifyCritical başlangıçta true. Sürümü bilinmeyen etkin bir kurulumla olası eşleşme ve CVSS ≥ 9,0 varsa hesap ve CVE başına tek sürüm doğrulama bildirimi oluştur. Kesin etkilenme iddiasında bulunma. Aynı olayda doğrulanmış kişisel risk, sürüm kontrolü ve genel puan sırasını uygula. Birden çok kurulum ve kural için tek olay oluştur. Tekilleştirmeyi kalıcı ve atomik uygula. Yeni bir yama veya sonradan doğrulanmış acil yükseliş ayrı olaydır.

Genel eşik ve doğrulama tercihi kişisel öncelik filtresinden bağımsızdır. off tüm anlık iletileri durdurur. digest bunları özete alır. Sessiz saatleri ve cihaz iznini denetle.

## Doğrulanmış aktif istismar

Preferences.activeExploitation varsayılan olarak false. Kullanıcı açtığında, CVSS puanı ve envanterden bağımsız olarak ilk doğrulama olayını bildir. Puansız kayıtları da dahil et. CISA KEV kaydı veya üreticinin doğrulanmış aktif istismar bildirimi gerekir. Kaynak ve doğrulama zamanını kaydet. EPSS, yüksek CVSS veya yalnızca kavram kanıtı bulunması yeterli değildir.

Açılışta geçmişi gönderme. Önceden yayımlanmış bir CVE için yeni doğrulama gelirse bildir. Aynı hesap ve CVE için tekrar içe aktarma, ikinci kaynak veya tercih değişikliği yeni bir aktif istismar uyarısı üretmesin. Eşzamanlı CVSS ve kişisel uyarıları aynı kayıtta birleştir ve gerekçeyi belirt. Geri çekilen kayıtlarda bekleyen iletileri iptal et. Kapalı mod, özet, sessiz saatler ve cihaz izni geçerlidir. Kişisel risk değerlendirmesi bu genel tercihten bağımsızdır.

## Mobil sözleşme

- GET /v1/cves için sort=personal parametresini sayfalama öncesinde uygula. Önce açık ve etkilenen kurulumlar, ardından olası eşleşmeler ve genel akış gelsin. Geri çekilenleri genel akışta tut. Grup içinde öncelik ve yayın tarihine göre sırala.
- Preferences.mode başlangıçta important, solutions başlangıçta true. Acil ve yüksek öncelikliler ile kullanıcının ayrıca takip ettiği çözümler anlık bildirim alır. urgent yalnız acil riskleri, all bütün eşleşmeleri, digest özeti seçer. solutions ayrı bir tercihtir. off tüm anlık iletileri durdurur. Uygulama içi kutu çalışmaya devam eder.
- Kurulumda internet ve critical null olabilir. Bilinmeyen durumu hayır olarak kaydetme. Oluşturma isteklerinde Idempotency-Key değerini aynı kullanıcı ve işlem kapsamında sakla. Sürüm çakışmalarında 409 döndür.
- Açık noktalar arasında Google challenge bağlama, hesap silme için yeniden kimlik doğrulamanın sunucuda sınanması, gizlilik metni ve cihaz kabulü var. Canlı anahtarları pakete ekleme.

### Claude’a gönderilecek mesaj • M3

~~~text
VulneMobil backend ve altyapısından sorumlusun. Bağlı GitHub deposunda main dalını kontrol et. Önce CLAUDE.md, docs/CLAUDE_HANDOFF.md, contracts/openapi.yaml ve karar testlerini incele. iPhone ve Mac istemcileri aynı sözleşmeyi kullanıyor. Kullanacağımız sunucuyu ben seçeceğim. Sunucu henüz belirtilmediyse backend kodunu ve yerel testleri geliştir, başka sunucuya kurulum yapma. Belirttiğim ortamda mevcut servisleri ve portları kontrol et, izole bir test kurulumu hazırla. Mobil uygulamayı değiştirme. Sözleşme uyuşmazlığını örnekle bildir, tek taraflı kırıcı değişiklik yapma.

Önce doğrulanmış Apple ve Google oturumu, kullanıcı izolasyonu, katalog, envanter, CVE akışı ve çözüm durumlarını uygula. Sonra veri eşitleme, kişiselleştirme, APNs, tekrar önleme ve izlemeyi tamamla. Test bildirimlerini yalnız ayrılmış test cihazlarına gönder. Anahtarları bana sohbet metni olarak yazdırma. Eksik ayarları adlarıyla bildir. Üretime geçişi ayrı tut.

Sözleşme ve karar testlerini, iki hesapla izolasyonu, yedekten dönmeyi ve yeni CVE’den çözüm güncellemesine kadar uçtan uca akışı doğrula. docs/BACKEND_RETURN.md içinde test API adresini, sözleşme sürümünü, test sonuçlarını, eksikleri ve Codex’in bağlanmak için ihtiyaç duyduğu gizli olmayan ayarları paylaş. Hazır olduğunda “Şimdi sıra tekrar Codex’te” de.
~~~

### Silme isteği

POST /v1/auth/reauth oturumun sahibiyle aynı sağlayıcı ve kullanıcıya ait taze kimlik kanıtını doğrular. DELETE /v1/me tek kullanımlık ve yalnız bu amaçla verilen kısa ömürlü reauthToken bekler. Silme başarıyla tamamlanınca oturumları ve cihaz bağlarını sunucuda iptal edin. Google sağlayıcısında challenge bağlama çözülmeden bu akışı canlıya açmayın.
