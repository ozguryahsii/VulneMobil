# VulneMobil · Sunucu teslim raporu

Sunucu yazıldı ve iki istemciye bağlandı. Yerel testler geçti. Sunucu seçilmediği için hiçbir yere dağıtım yapılmadı, gerçek kullanıcıya bildirim gönderilmedi. Gerçek Apple, Google ve APNs hesaplarıyla hiçbir deneme yapılmadı.

| Başlık | Sonuç ve kanıt |
|---|---|
| Kod ve API sürümü | `backend/`, API 1.12.0, 47 işlemin tamamı. Sözleşme dışında `GET /healthz` ve yalnız test ortamında açılan `/trial/*` var |
| Kurulum, geçiş, geri alma | [backend/README.md](../backend/README.md). `migrate` ve `migrate --to 0`. Geri alma bütün veriyi siler |
| Test adresi | Yerel: `http://127.0.0.1:8787`. Mac uygulaması sunucuyu kendisi açar. Değişken adları backend/README.md içinde |
| Misafir ve iki hesapla izolasyon | Geçti. Bir hesabın diğerine ait kayıtları okuması, değiştirmesi ve silmesi reddedildi. Misafir yanıtında kişisel eşleşme yok. Aynı ayrım iki uygulamanın ekranlarından da denendi |
| Apple, Google, masaüstü, oturum yenileme | İmza, issuer, audience, süre, nonce ve tek kullanım denetimleri taklit sağlayıcıyla geçti. Kullanılmış yenileme anahtarı oturumu kapatır. Gerçek sağlayıcı denenmedi |
| Çıkış, cihaz iptali, silme | Geçti. Silme için yeni kimlik kanıtı şart. Telefon hesap değiştirince eski hesabın cihaz kaydı kalkar |
| CVE kaynakları | cvelistV5 ve CISA KEV gerçek veriyle çalıştı: 1999'dan bugüne 433.281 CVE, 1.863 KEV kaydı. Geçmiş arka planda, kesilirse kaldığı yerden yüklenir. EPSS ve NVD yalnız örnek dosyayla sınandı. İlk eşitleme ve eski kayıtlar uyarı üretmez. Kesinti, bozuk kayıt, eski kopya ve geri çekilme testleri geçti |
| Eşik, istismar, doğrulama, tekilleştirme | Geçti. Eşzamanlı işleme, yeniden teslim, birden çok kurulum ve kural aynı olayda tek uyarı verir. Kapalı, özet, sessiz saat ve erteleme sınandı |
| APNs ve Mac bildirimleri | APNs isteği, hata yanıtları ve yeniden denemeler taklit sunucuyla geçti, gerçek gönderim yok. Mac uygulaması uyarıları sunucudan alıyor, bildirimin ekranda görünmesi elle denenmedi |
| Yedekten dönüş, başarısız işler | Geçti. Döküm alma, geri yükleme, şemayı geri alma ve başarısız işi yeniden deneme |

## Çalıştırılan kontroller

| Kontrol | Sonuç |
|---|---|
| `backend`: `uv run pytest`, `ruff` | 152 test geçti. Önceki 109 test [GitHub üzerinde de geçti, gerçek PostgreSQL 16 ve 17 üzerinde](https://github.com/ozguryahsii/VulneMobil/actions/runs/51173104856) |
| `backend/tests/celery_check.py` | Celery ve Redis zamanlaması bir değişikliği işledi |
| `scripts/check-trial.sh` | Sözleşmenin 15 okuma denetimi ve iPhone ekranları, paketlenen gerçek sunucuya karşı geçti. Ekranlar Jest ile çalıştı, telefonda değil |
| `scripts/iphone.sh` ve gerçek iPhone derlemesi | [Geçti](https://github.com/ozguryahsii/VulneMobil/actions/runs/51193386076). iOS cihaz SDK'sı ile arm64 olarak, imzasız derlendi. İmzalama ve fiziksel telefona kurulum denenmedi |
| iPhone simülatörü, yerel sunucuyla | [Geçti](https://github.com/ozguryahsii/VulneMobil/actions/runs/51201828691). Uygulama Mac'in ağ adresine HTTP ile bağlandı. Eşleştirme kodu, hesap A, ürün ekleme, sürüm girme, yeni CVE uyarısı, ayrıntı ve yeniden açılışta oturum denendi. [Sonraki çalışmada](https://github.com/ozguryahsii/VulneMobil/actions/runs/51210163480) iOS kaydı, yerel bildirimin ekran şeridine gönderildiğini gösterdi. Şeridin görüntüsü alınamadı. [Son çalışmada](https://github.com/ozguryahsii/VulneMobil/actions/runs/51236960812) **Etkileniyorum** formu ve plan ekranı, ayrıca küçük ekranda büyük yazıyla beş sekme de denendi |
| iPhone simülatörü, örnek veriyle | [Geçti](https://github.com/ozguryahsii/VulneMobil/actions/runs/51180396278). `.maestro/ios-demo.yaml` baştan sona çalıştı |
| `apps/macos/trial.mjs` | [Intel ve Apple Silicon üzerinde macOS 15 ile geçti](https://github.com/ozguryahsii/VulneMobil/actions/runs/51173104864). `scripts/mac.sh` ile derlenen uygulama kendi sunucusuyla açıldı. Misafir akışı, ürün ekleme, yeni CVE, istismar, tek yama uyarısı, iki hesap ayrımı ve yeniden açılışta kalıcılık denendi. Kapanınca sunucu da durdu. Dış kaynaklar bu testte kapalıydı |
| `npm run format`, `check`, `test:ios`, masaüstü arayüz testleri | 39, 3 ve 3 test geçti |

## Tam geçmişle ölçülenler

- Apache HTTP Server 2.4.49 eklenince 87 etkileyen, 54 olası kayıt 0,05 saniyede geldi. Akış ve arama sorguları 0,07 saniyenin altında kaldı.
- Ürün araması tam adı öne alır, sonra en çok kaydı olanları sıralar.
- 433.281 kaydın 176.083'ünde kaynak puanı yok, çoğu 2023 ve öncesi. NVD tamamlayacak. Bu adım yalnız örnek veriyle sınandı, NVD'ye buradan erişilemiyor.
- [Paylaşılan sunucu ayarları ve ölçümler](../backend/README.md#başka-uygulamalarla-paylaşılan-sunucu). Docker ile burada açıldı, süreçler zorla kapatılıp yeniden başlatıldı. Hiçbir sunucuya kurulmadı.

## İstemcilerde değişenler

- **Mac:** `VM_TRIAL=1` derlemesi sunucuyu, Python'u ve PostgreSQL'i içinde taşır. Uygulama açılınca başlar, kapanınca durur. **Deneme** menüsü kurgusal olayları ve iPhone erişimini yönetir.
- **iPhone:** `EXPO_PUBLIC_TRIAL=1` ile Mac adresi, eşleştirme kodu ve iki test hesabı. Uygulama açıkken beş saniyede bir sorar ve yerel bildirim gösterir. Uygulama kapalıyken bildirim gelmez.
- **Ortak:** Giderilen veya ertelenen kayıtlar artık "Seni etkileyenler" altında görünmüyor. Kurulumlar kimlik yerine ürün ve sürümle, zamanlar yerel saatle yazılıyor. Aynı ürün ayrıntıda bir kez listeleniyor. iPhone, uygulama açıkken gelen bildirimi de gösteriyor.
- Düz HTTP yalnız deneme derlemesinde ve yalnız yerel adreslere açık. Test hesapları `VM_ENV=test` dışında sunucunun açılmasını engeller.

## API 1.5.0 ile kapanan noktalar

Eklenen alanlar isteğe bağlıdır, eski istemciler çalışmaya devam eder.

| Konu | Şimdi |
|---|---|
| Ürün adı | Envanter ve kayıt ayrıntısı `productName` döndürür, ekranlar adı gösterir |
| Sürüm aralığı | `untilInclusive` eklendi. "4.2 dahil", "4.2 öncesi" ve "4.2 ve sonrası" ayrı ayrı yazılır |
| Kurulum durumu | `Match.status` açık, giderildi veya ertelendi bilgisini taşır |
| Saat dilimi | İstemci cihazın saat dilimini gönderir. Sessiz saatler ve 09.00 özeti ona uyar |
| Apple ve Google girişi | Deneme sunucusu gerçek belirteçlerin imzasını, issuer, audience, süre ve nonce değerini denetler. Mac'te Google tarayıcıdan, Apple imzalı küçük bir yardımcı programla çalışır |

## API 1.6.0 · Açık giderme planı

Envanterdeki üründe **Planladım**, henüz ekli olmayan üründe **Etkileniyorum** sürümü ve ortam sayısını sorar, açığı **Plan** sekmesine ekler. Kullanıcı kaç ortamda giderdiğini işaretler. Hepsi bitince uygulama yeni sürümü sorar.

- **Sürüm değişimi:** Envanter, bütün ortamlar bitip yeni sürüm girilene kadar eski sürümde kalır. Sonra yeni CVE'ler yeni sürüme göre değerlendirilir. Uyarı metni sürümü de yazar.
- **Yeni sürümün bilinen açıkları:** Plan ekranında ayrı bir kartta listelenir, ayrıca bildirim göndermez.
- **Yeni sürüm de aynı açıktan etkileniyorsa:** Sunucu `still_affected` ile uyarır. Kullanıcı yine de kaydederse plan yeni sürüm için sıfırdan başlar.
- **Aynı kurulumdaki diğer planlar:** Yeni sürüm onları da kapsam dışında bırakıyorsa kendiliğinden tamamlanır.
- **Sürüm değişmeden giderme:** **Sürüm değişmedi** ile plan kapanır. Kaynakların doğrulayamadığı bir sürüm girilirse kullanıcının beyanı esas alınır.
- **Açığın düğmeleri:** Etkilenmiyorum, Giderdim, Planladım. Erteleme düğmesi kalktı, yalnız Uyarılar listesinde duruyor. Etkilenmiyorum, `resolved` durumunu `not_affected` gerekçesiyle saklar.
- **İlerleme panosu:** Toplam yüzde, süren, sürüm bekleyen, tamamlanan ve acil planlar, birden çok üründe ürün başına ilerleme.

Veritabanı geçişi `002_plans`. Örnek verili demo sürümünde plan ekranı yok.

## API 1.7.0 ile kapanan noktalar

| Konu | Şimdi |
|---|---|
| Üreticinin istismar bildirimi | Üreticinin kendi CVE kaydındaki açıklaması otomatik okunur. Yalnız etkilenen ürünün üreticisi sayılır, olumsuz, koşullu veya belirsiz cümleler sayılmaz. Üretici sözünü geri alırsa işaret kalkar. 1999'dan bugüne bütün arşivde denendi: Apple, Cisco, Mozilla, Microsoft ve benzeri üreticilerden 120'den fazla kayıt bulundu, farklı üreticilerden örnekler elle okundu. Bildirimini yalnız kendi sitesinde yayımlayan üreticiler için `confirm-exploitation` komutu duruyor |
| Hesap silmede Apple iptali | iPhone, `POST /v1/auth/reauth` ile Apple kodunu da gönderir (`authorizationCode`, isteğe bağlı). Sunucu hesap silindikten sonra Apple'daki erişimi kaldırır, Apple yanıt vermezse yaklaşık bir gün yeniden dener. Silme hiçbir durumda Apple'ı beklemez. Taklit Apple yanıtlarıyla sınandı, gerçek Apple anahtarıyla denenmedi |
| Gizlilik ve kullanım koşulları | Türkçe ve İngilizce. Giriş ekranından ve Hesap sekmesinden açılır, sunucu aynı metni `/legal/privacy` ve `/legal/terms` adreslerinde gösterir |

## API 1.8.0 · Akış ve envanter

- **Kartlar:** Listede ürün, CVE kodu, başlık, etkilenen sürümler, CVSS, çözüm durumu ve tarih var. Uzun açıklama ayrıntıda.
- **Sekmeler:** Tüm açıklar (`sort=published`) ve Benim ürünlerim (`scope=personal`). Envanteri dolu olan ikincisiyle başlar.
- **Sıralama:** `sort` artık `cve` ve `score` da alır. CVE kodu sayı olarak karşılaştırılır. `005_feed_order` iki dizin ekler. 440.000 sentetik kayıtta geçiş 2 saniye, sorgular 0,1 saniyenin altında.
- **İstismar filtresi:** `exploited=true` CISA KEV veya üretici doğrulaması demek. `false`, bilinen istismar olmadığını söyler, istismar edilemeyeceğini söylemez.
- **Ürün ekleme:** Önce sürüm sorulur. Katalog `vendorName` ve `cveCount` döndürür, çünkü aynı adı taşıyan ürünler var. Örneğin gerçek kayıtlarda beş ayrı "PHP" çıkıyor.

Uygulamadan önce sunucu güncellenmeli. Eski sunucu yeni iki sıralamayı reddeder ve istismar filtresini yok sayar.

## API 1.9.0 · Sürüm listesi

- **Uygulama:** Sürüm sorulan her yerde (ürün ekleme, envanter düzenleme, plan) açılır liste çıkar. Yazdıkça daralır. Altındaki **Sürümüm listede yok, elle gireyim** her zaman durur. Liste alınamazsa alan doğrudan açılır.
- **Uç nokta:** `GET /v1/products/{id}/versions`, en yeni sürüm üstte. `source` listenin nereden geldiğini söyler.
- **`releases`:** 372 yaygın ürünün yayımlanmış sürümleri (gerçek CVE arşivinde 248'i bir ürün adıyla eşleşti), [endoflife.date](https://endoflife.date) verisinden (MIT lisansı). Sunucu iki arşivi (toplam 1,8 MB) günde bir GitHub'dan bütün olarak indirir. Hangi ürünün seçildiği hiçbir istekte yer almaz. Ürün, üretici ve ad birlikte uyuşursa eşleşir.
- **`records`:** Diğer ürünlerde CVE kayıtlarında geçen sürümler. Bu liste eksik olabilir, uygulama bunu yazar. Kayıtlarında sürüm geçmeyen ürünlerde liste boştur, sürüm elle yazılır.
- **NVD ürün kataloğu** seçilmedi: istek sınırı var ve her ürün için ayrı sorgu gerekir.

Eski sunucuda uygulama elle girişle çalışır.

## API 1.10.0 · AnyAny bağlantısı

Ayrıntılar [ANYANY.md](ANYANY.md) içinde. Veritabanı geçişi yok, eklenenler eski istemcileri etkilemez.

- **Uç noktalar:** `GET /v1/public/products` (`q` veya `cpe`) ve `GET /v1/public/products/{id}/vulnerabilities` (`version`, `distro`). Oturum istemez, gelse de okumaz. IP başına beş dakikada 120 ve 60 istek. `GET /v1/products` de `cpe` alır.
- **Sürüm karşılaştırması:** `9.6p1` ve `1.1.1k` biçimleri artık sıralanıyor. Bu, envanterdeki OpenSSH ve OpenSSL sürümlerinin değerlendirmesini de netleştirir, bazı "belli değil" kayıtlar kesinleşir. `1.18.0-0ubuntu1.4` gibi paket sürümlerinin ön kısmı yalnız bağlantı ekranında kullanılır. Envanterde eskisi gibi belirsiz kalır, çünkü paket yamalı olabilir.
- **Gizlilik:** Uvicorn'un erişim günlüğü `deploy/compose.yaml` ve `Dockerfile` içinde kapatıldı. Açık kalsaydı IP adresiyle birlikte sorulan ürünü yazardı. Önündeki web sunucusunun günlüğü ayrıca kontrol edilmeli.
- **Sıra:** Önce sunucu, sonra uygulama güncellenmeli. Eski sunucuda bağlantı ekranı "Bilgi alınamadı" der.

| Kontrol | Sonuç |
|---|---|
| `uv run pytest`, `ruff` | 181 test geçti |
| `npm run check`, `test:ios`, `test:server`, `test:store`, `test:signin` | 49, 7, 4, 2 ve 5 test geçti |
| Masaüstü arayüz testleri | 4 test geçti |
| `scripts/check-trial.sh` | Paketlenen gerçek sunucuya karşı geçti. Bağlantı, giriş, takip ve envantere ekleme iPhone ekranlarında Jest ile denendi |
| `apps/macos/trial.mjs` | Linux'ta Electron ile geçti. Bağlantı `open-url` olayı taklit edilerek verildi |
| Gerçek arşiv, 433.973 CVE | Listedeki 40 üründen 38'i CPE ile bulundu, IIS adla soruldu, RDP katalogda yok. nginx 1.18.0 için 26 etkileyen, 17 belirsiz kayıt 0,01 saniyede geldi. En büyük ürün Linux çekirdeği 2 saniye sürdü |

- **Metin olarak yazılmış aralıklar:** GitHub'ın kayıtları aralığı sürüm alanına yazıyor (`>= 1.0.3, < 3.5.0`). Sunucu bunu okuyamıyor, kayda "belli değil" diyordu. 23.605 GitHub kaydının 19.766'sı artık karşılaştırılabiliyor (gerçek CVE arşivinde sayıldı). jQuery 1.9.1 için CVE-2020-11023 "etkiliyor" oldu, CVE-2020-11022 listeden çıktı, çünkü kayıtta aralık 1.12.0'dan başlıyor. Ön sürüm adı içeren aralıklar (`3.0.0-beta.1`) eskisi gibi belirsiz kalır. Geçiş gerekmez. Envanterdeki eşleşmeler, kayıt ya da envanter satırı yeniden değerlendirildiğinde güncellenir.

GitHub'daki Mac'lerde: iPhone simülatöründe demo akışı bağlantı ekranlarıyla birlikte geçti, Mac deneme uygulaması Apple Silicon ve Intel'de geçti. `scripts/iphone.sh --simulator` uygulamayı kurdu, bağlantı iOS'un "VulneMobil'de aç" sorusunu getirdi. Xcode 27.3 ile simülatör derlemesi geçti. Aynı sürümle telefon derlemesi çalışmadı, çünkü GitHub makine ayırmadı.

**Çalıştırılmadı:** `--simulator --real` (Mac uygulamasının sunucusuyla), macOS'ta `open` komutu.

Proje sahibi 24 Aralık'ta AnyAny'nin düğmesini gerçek telefonda denedi: VulneMobil doğru ürün ve sürümle açıldı, `--demo` kurulumunda akış çalıştı. Canlı sunucuya bağlı kurulum bilgi alamadı. Ekran artık böyle bir hatanın nedenini yazıyor, `scripts/iphone.sh` de kurarken sunucunun bu özelliği destekleyip desteklemediğine bakıyor.

## Açık noktalar

| Konu | Neyi bekliyor |
|---|---|
| Kaynak metinleri | CVE açıklamaları kaynaktaki dilde, çoğu İngilizce. Çeviri hizmeti seçimi gerekiyor |
| Gizlilik ve kullanım koşulları | Yayımlayan, iletişim adresi ve sunucunun yeri `backend/vm/legal.json` içinde. Bir hukukçu gözden geçirmeli, özellikle KVKK'nın yurt dışına aktarım kuralları için |
| App Store | Adımlar, mağaza metinleri ve Apple'ın sorularına yanıtlar [APP_STORE.md](APP_STORE.md) içinde. Yükleme betiği gerçek Apple hesabıyla henüz denenmedi |

## Çalıştırılmayan kontroller

- Gerçek Apple ve Google hesabıyla giriş. Kod macOS üzerinde derlendi, sahte ve yanlış yanıtlar reddedildi. İlk gerçek giriş proje sahibinin Mac'inde ve telefonunda olacak
- Gerçek APNs, yayın sunucusundaki Apple tarayıcı akışı
- FIRST EPSS ve NVD'den gerçek indirme. Geliştirme ortamının ağı bu adreslere kapalıydı. Mac uygulaması ilk açılışta deneyecek
- Fiziksel iPhone, Xcode ile imzalama, telefondan Wi-Fi üzerinden Mac'e bağlanma, macOS güvenlik duvarı izni
- Yük testi, HTTPS sonlandırma, yayın ortamı yedekleme düzeni

## Yayına geçmeden gerekenler

Sunucu ve alan adı seçimi, ücretli Apple geliştirici hesabı, APNs anahtarı, Apple hizmet kimliği, Google istemci kimlikleri, gizlilik ve kullanım metinleri. Anahtarlar sohbete veya depoya yazılmamalı, sunucuda dosya olarak durmalı.

## API 1.11.0 · Mağaza öncesi hata taraması

- `GET /v1/findings` isteğe bağlı `cveId` alıyor. Uygulama artık bütün bulguları değil, yalnız açık kaydın bulgularını istiyor. 8.000 kayıtlık yapay Linux çekirdeği verisinde her yenileme 229 ek istek yapıyordu, şimdi kayıt başına 1 istek yapılıyor.
- Eski uygulamalar yeni sunucuyla çalışır. Yeni uygulama eski sunucuda da çalışır, ancak kayıt açılırken bütün bulguları indirir. Bu yüzden önce sunucu güncellenmeli.
- Uyarılar 100'lük sayfalarla açılıyor. Bildirime dokununca ve uygulamaya dönünce listeler sessizce yenileniyor. İlk ekranda seçilen dil girişe taşınıyor.
- Kayıttan geri dönünce liste bırakıldığı yerde açılıyor. İlk ekran telefonun diliyle açılıyor (Türkçe ya da İngilizce, ikisi de yoksa İngilizce). Bir ve iki harfli aramalarda tam ad önce geliyor. 100.000 yapay üründe "go" araması 0,05 saniye, tek harf 0,3 saniye sürdü.
- Uygulama davranışları `apps/mobile/live.test.js` içinde sahte sunucuyla sınanıyor. Canlı sunucuda ve gerçek telefonda denenmedi.

## API 1.12.0 · Bildirim sesi

- Hesap > Bildirim sesi altında dört ses var, varsayılan Hayalet. Seçim hesapta saklanır (`preferences.sound`, 007 geçişi) ve APNs bildirimi seçilen dosyanın adını taşır.
- Ses dosyası olmayan eski uygulamalar standart sesi çalar. Yeni uygulamadaki seçim yeni sunucu ister, bu yüzden önce sunucu güncellenmeli.
- Mac uygulaması aynı sesi kendisi çalar. iPhone'da ve gerçek APNs ile denenmedi.

## Eşleştirme kuralı 2 · Yanlış "etkileniyorsun" sonucu

- Bazı CVE kayıtları hem "listelenmeyen her sürüm etkilenir" der hem de yalnız sonu belli etkilenen aralıklar verir (ör. CVE-2024-4577). Kural bu varsayılana uyduğu için düzeltilmiş sürümler de etkileniyor görünüyordu. 25 Aralık 2026 arşivinde 5.392 kayıt bu biçimde.
- Artık kaynağın belirttiği düzeltme varsayılanı ezer: aynı daldaki sonraki sürümler ve bütün aralıkların üstündeki sürümler "etkilenmiyor" olur. Kaynak düzeltme belirtmiyorsa ("6.5.22 ve öncesi" gibi) sonuç "kontrol et" olur, açık gizlenmez.
- Tek tek sürüm listeleyen veya "unaffected" satırı da içeren kayıtlarda varsayılan eskisi gibi geçerlidir.
- `8.1.*` biçimindeki aralık başlangıcı 8.1 olarak okunuyor. Önceden bu kayıtlar her sürüm için "kontrol et" veriyordu.
- Sunucu güncellendikten sonra mevcut bulgular için bir kez `python -m vm.cli reassess` çalıştırılmalı. Bildirim göndermez. Canlı sunucuda henüz çalıştırılmadı.
