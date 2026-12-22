# M3 için taslak · kabul bekliyor

OpenAPI 3.1, API 1.3.0, /v1. Hesap yalnız bearer oturumundan belirlenir. Apple ve Google kimlik belirteçleri sunucuda doğrulanmalı. Tek kullanımlık challenge, sağlayıcıya bağlı doğrulama, refresh rotasyonu ve logout iptali gereklidir. Google SDK akışında nonce bağlama henüz doğrulanmadı. Sunucu kabul kuralları kesinleşmeden canlı kullanım yapılmamalı.

APNs doğrudan cihaz tokenı, environment ve permission kullanır. Bildirimde opak alertId ve genel metin bulunur. Oturumla alerts/{id} ardından cves/{cveId} okunur. Çıkışta cihaz bağını sunucuda da kaldırın. Gerçek gönderim ve tekrar denemeler M4'te kontrol edilecek.

CVE kaydı, üretici bülteni, CISA KEV ve FIRST EPSS verilerini kaynak ve zaman bilgisiyle ayırın. Demo aralığı yalnız sentetik ürüne aittir. Liste sıralamasında eşitlikleri cveId ile çözün. Örnekler ve kararlar contracts altında. Açık konular için TEST_REPORT.md dosyasına bakın.

## Misafir ve bildirim kararları · 1.3.0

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
VulneMobil backend ve altyapısından sorumlusun. Ekteki devir paketini aç. Önce VulneMobil.md, docs/CLAUDE_HANDOFF.md, contracts/openapi.yaml ve karar testlerini incele. Kullanacağımız sunucuyu ben seçeceğim. Sunucu henüz belirtilmediyse backend kodunu ve yerel testleri geliştir, başka sunucuya kurulum yapma. Belirttiğim ortamda mevcut servisleri ve portları kontrol et, izole bir test kurulumu hazırla. Mobil uygulamayı değiştirme. Sözleşme uyuşmazlığını örnekle bildir, tek taraflı kırıcı değişiklik yapma.

Önce doğrulanmış Apple ve Google oturumu, kullanıcı izolasyonu, katalog, envanter, CVE akışı ve çözüm durumlarını uygula. Sonra veri eşitleme, kişiselleştirme, APNs, tekrar önleme ve izlemeyi tamamla. Test bildirimlerini yalnız ayrılmış test cihazlarına gönder. Anahtarları bana sohbet metni olarak yazdırma. Eksik ayarları adlarıyla bildir. Üretime geçişi ayrı tut.

Sözleşme ve karar testlerini, iki hesapla izolasyonu, yedekten dönmeyi ve yeni CVE’den çözüm güncellemesine kadar uçtan uca akışı doğrula. docs/BACKEND_RETURN.md içinde test API adresini, sözleşme sürümünü, test sonuçlarını, eksikleri ve Codex’in bağlanmak için ihtiyaç duyduğu gizli olmayan ayarları paylaş. Hazır olduğunda “Şimdi sıra tekrar Codex’te” de.
~~~

### Silme isteği

POST /v1/auth/reauth oturumun sahibiyle aynı sağlayıcı ve kullanıcıya ait taze kimlik kanıtını doğrular. DELETE /v1/me tek kullanımlık ve yalnız bu amaçla verilen kısa ömürlü reauthToken bekler. Silme başarıyla tamamlanınca oturumları ve cihaz bağlarını sunucuda iptal edin. Google sağlayıcısında challenge bağlama çözülmeden bu akışı canlıya açmayın.
