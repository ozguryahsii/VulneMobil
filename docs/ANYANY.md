# AnyAny bağlantısı

AnyAny taradığı sunucuda bulduğu ürünü VulneMobil'de açar. VulneMobil o sürümün bilinen açıklarını listeler. İki uygulama arasında başka veri alışverişi yok.

## Bağlantı biçimi, sürüm 1

```
vulnemobil://incele?v=1&urun=<ürün>&surum=<sürüm>&kaynak=anyany[&dagitim=<dağıtım>][&cpe=<cpe>]
```

| Alan | Zorunlu | Kural | Anlamı |
|---|---|---|---|
| `v` | Hayır | `1` veya `1.x`. Boşsa 1 | Başka bir ana sürümde "Güncelleme gerekiyor" yazar |
| `urun` | Evet | 1–64 karakter. İngilizce harf, rakam, boşluk ve `. - _ + /`. Yol parçası olarak `..` geçersiz | Listedeki `id`. Listede yoksa AnyAny'nin gördüğü ad |
| `surum` | Hayır | 1–32 karakter. Harf, rakam ve `. - _ + : ~` | Sunucunun bildirdiği sürüm |
| `dagitim` | Hayır | 1–24 karakter. Harf, rakam ve `-` | `ubuntu`, `debian`, `rhel` gibi |
| `cpe` | Hayır | `cpe:2.3:` ile başlar, en çok 256 karakter, boşluksuz | Eşleştirmede ürün adından önce gelir. `surum` yoksa içindeki sürüm kullanılır |
| `kaynak` | Hayır | 1–32 karakter. Harf, rakam ve `. _ -` | `anyany` ise ekranda "AnyAny'den geldi" yazar |

```
vulnemobil://incele?v=1&urun=nginx&surum=1.18.0&kaynak=anyany
vulnemobil://incele?v=1&urun=openssh&surum=9.6p1&dagitim=ubuntu&kaynak=anyany
vulnemobil://incele?v=1&urun=wordpress&kaynak=anyany
vulnemobil://incele?v=1&urun=nginx&surum=1.18.0&cpe=cpe%3A2.3%3Aa%3Af5%3Anginx%3A1.18.0%3A*%3A*%3A*%3A*%3A*%3A*%3A*
```

- Değerler bir kez URL kodlanır. Dart'ta `Uri(queryParameters: …)` doğru sonucu verir: boşluk `+` olur, artı işareti `%2B`.
- Boş isteğe bağlı alan yok sayılır. Bilinmeyen alan hata vermez.
- Bilinen bir alan geçersizse ya da iki kez geçerse ekranda yalnız "Bağlantı okunamadı" yazar, gelen değer gösterilmez. Bağlantının tamamı en çok 2048 karakterdir.
- `incele` dışındaki yollar uygulamayı ana ekranda açar.

**Bağlantıya asla konmaz:** taranan adres, IP, host adı, port ve servis karşılama metni (banner). VulneMobil bu alanları tanımaz, gelirse okumadan atar.

## Ortak ürün listesi

[contracts/anyany-products.json](../contracts/anyany-products.json), 40 ürün. `urun` için `id` kullanılır. `aliases` AnyAny'nin gördüğü adı `id` ile eşleştirmek içindir, büyük küçük harf ve noktalama fark etmez. `cpe` sürümsüzdür, bağlantıya konması gerekmez: VulneMobil aynı listeyi içinde taşır.

`microsoft-rdp` için `cpe` boş. RDP açıkları katalogda Windows sürümlerinin altında durur ve bağlantı "Bu ürün katalogda yok" der. IIS için de katalogda yalnız bir kayıt var, çoğu açık Windows Server altında.

## AnyAny tarafında yapılacaklar

- `Info.plist` içindeki `LSApplicationQueriesSchemes` listesine `vulnemobil` ekle. Eklenmezse iOS, VulneMobil kurulu olsa bile `canLaunchUrl` için "yok" yanıtını verir.
- Düğmeyi yalnız VulneMobil kuruluysa göster. VulneMobil mağazaya çıkınca, kurulu değilse App Store sayfasına yönlendirilebilir.
- MariaDB bağlantı karşılamasında sürümün önüne `5.5.5-` koyar. Bu ön eki çıkarıp gönder.

## VulneMobil ne yapar

1. Ürünü katalogda önce CPE, sonra ad ve diğer adlarla arar. Tek eşleşme açılır, birden çoğu kısa listeyle sorulur. Hiçbiri yoksa ürün adıyla dolu bir arama kutusu çıkar.
2. Sürümü etkileyen açıkları CVSS puanına göre, istismar edildiği bilinenleri işaretleyerek listeler. Kaynağın sürümü açıkça vermediği kayıtlar altta, ayrı başlıkta durur.
3. **Envanterime ekle** ve **Takip et** ancak dokununca çalışır. Misafir önce giriş yapar ve aynı ürüne döner.

Başlıkta ürünün `contracts/anyany-products.json` içindeki adı yazar (`microsoft-iis` yerine "Microsoft IIS"). Listede olmayan ürün, geldiği gibi yazılır. İstek başarısız olursa ekran nedenini söyler: sunucuya ulaşılamıyor, sunucu adresi ayarlanmamış, sunucu eski sürüm ya da sunucu hata verdi.

Giriş ekranındayken gelen bağlantı bellekte bekler, kapatılan uygulamada saklanmaz. Arama ve liste istekleri hesap bilgisi taşımaz (`/v1/public/…`), sunucu sorulan ürünü kaydetmez. Envantere eklenen ürün hesapta, envanterin geri kalanı gibi saklanır.

**Sınırlar:** Eski CVE kayıtlarının bir kısmında ürün ya da sürüm alanı boş, bunlar listede çıkmaz. Boş liste güvenli demek değildir, ekran da bunu yazar. Aynı ürün katalogda birden çok üretici adıyla durabilir. Her biri kendi kayıtlarını gösterir, en çok kaydı olan üsttedir. Adla aramada tam eşleşen adlar (üreticili ya da üreticisiz yazılmış) önce gelir.

## Simülatörde AnyAny ile birlikte deneme

Mac'te, VulneMobil klasöründe:

```sh
./scripts/iphone.sh --simulator
```

Uygulamayı açık olan iPhone simülatörüne kurar, açık yoksa birini açar. Kablo, Apple hesabı ve sunucu gerekmez. AnyAny aynı simülatöre kurulmalı. Sonra VulneMobil'de **Misafir olarak göz at**'a ya da **Demo hesabıyla dene**'ye dokun ve AnyAny'deki düğmeye bas.

Demo kipinde yalnız `nginx`, `openssh` ve `wordpress` bulunur, kayıtları uydurmadır. Diğer ürünlerde "Bu ürün katalogda yok" yazması doğrudur. Gerçek kayıtlarla denemek için `--simulator --real` kullan. Bu sürüm Mac uygulamasının içindeki sunucuya bağlanır, Mac uygulaması da güncel olmalı.

## Elle deneme

iPhone simülatörü, uygulama kuruluyken:

```sh
xcrun simctl openurl booted "vulnemobil://incele?v=1&urun=nginx&surum=1.18.0&kaynak=anyany"
```

Mac, paketlenmiş uygulama bir kez açıldıktan sonra:

```sh
open "vulnemobil://incele?v=1&urun=openssh&surum=9.6p1&dagitim=ubuntu"
```

Demo kipinde nginx, OpenSSH ve WordPress için uydurulmuş kayıtlar var.

**Aynı telefonda iki VulneMobil:** Deneme sürümü (`com.vulnemobil.deneme`) ve mağaza sürümü (`com.vulnemobil.app`) aynı adresi kullanır. İkisi de kuruluysa hangisinin açılacağına iOS karar verir. Mağaza sürümünü kurunca deneme sürümünü sil.

## Kod

`apps/mobile/incele.ts` bağlantıyı okur, `link.ts` bekletir, `LinkScreen.tsx` gösterir. Mac aynı dosyaları kullanır. iPhone'da adresi `app/+native-intent.tsx`, Mac'te `main.cjs` karşılar. Ayrı bir Expo Router sayfası yok: bağlantı ana ekranın üstünde açılır, böylece alttaki ekranda yazılanlar kaybolmaz.
