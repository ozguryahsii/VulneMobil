# iPhone'a deneme sürümü kurma

Gerekenler: Xcode kurulu bir Mac, iPhone ve kablo. Xcode > Settings > Accounts içinde Apple hesabınla giriş yapmış olmalısın.

## Kurulum ve güncelleme

Telefonu kabloyla bağla, kilidini aç ve Terminal'de çalıştır:

```sh
cd ~/VulneMobil-deneme
git pull
./scripts/ios-xcode.sh
```

Betik Mac uygulamasını kurup açar, iPhone uygulamasını derler, imzalar ve telefona yükler. Apple ekibini Xcode'daki hesabından kendisi bulur, ücretli olanı seçer. Eksikse Node ve CocoaPods'u Homebrew ile kurar. Mac uygulaması değişmediyse yeniden kurulmaz.

Telefon hazır değilse ne yapacağını yazar ve beş dakika bekler. İlk kurulumda sorulabilecekler:

- **Bu Bilgisayara Güven:** telefonda onayla.
- **Geliştirici Modu:** Ayarlar > Gizlilik ve Güvenlik > Geliştirici Modu. Telefon yeniden başlar, betik beklemeye devam eder.
- **Anahtar Zinciri:** Mac parolanı yaz, **Her Zaman İzin Ver**'i seç.
- **Güvenilmeyen Geliştirici:** Ayarlar > Genel > VPN ve Aygıt Yönetimi. Apple hesabına dokun ve güven.

Kurulumdan sonra kabloyu çıkarabilirsin.

## Kendi sunucuna bağlanma

Sunucu adresini bir kez ver:

```sh
./scripts/ios-xcode.sh --phone --server https://sunucu.adresin
```

Betik adresi depoya girmeyen `.env` dosyasında saklar. Sonraki güncellemelerde `./scripts/ios-xcode.sh --phone` yeterli. Bu sürüm adres, eşleştirme kodu ve test hesabı sormaz. Apple hesabınla ya da misafir olarak girersin. Bildirimler uygulama açıkken görünür. Mac'teki sunucuya dönmek için `--server mac` kullan.

Sunucudaki `VM_APPLE_AUDIENCES`, betiğin yazdığı uygulama kimliğiyle aynı olmalı. Varsayılan `com.vulnemobil.deneme`.

## Mac'teki sunucuya bağlanma

1. Mac uygulaması açık kaldığı sürece sunucu çalışır. Menüsünde **Deneme > iPhone erişimi**'ni işaretle. Ekranda bir adres ve bir eşleştirme kodu görünür.
2. iPhone ve Mac aynı Wi-Fi ağında olsun. iPhone uygulamasına adresi ve kodu yaz, **Test hesabı A ile gir**'e dokun. Yerel ağ izni sorulursa izin ver.

Kendi Apple veya Google hesabınla girmek için yalnız adresi yaz, kod gerekmez.

Deneme sürümünde bildirimler yalnız iPhone uygulaması açıkken görünür.

## Apple ve Google ile giriş

Apple düğmesi ücretli Apple geliştirici ekibiyle ek ayar istemeden gelir. Google düğmesi için `.env` dosyasında Google kimliği gerekir. Adımlar [Mac belgesinde](MAC.md#apple-ve-google-ile-giriş), iki uygulama aynı dosyayı okur. `.env` değişince `scripts/ios-xcode.sh` komutunu yeniden çalıştır.

## Seçenekler

| Komut | Sonuç |
|---|---|
| `scripts/ios-xcode.sh --phone` | Yalnız iPhone uygulamasını kurar |
| `scripts/iphone.sh --xcode` | Kurmak yerine projeyi Xcode'da açar |
| `scripts/iphone.sh --demo` | Yalnız örnek veri. Sunucu gerekmez |
| `VM_PAID_TEAM=0 scripts/iphone.sh` | Ücretsiz Apple hesabı için, çoğu zaman kendiliğinden seçilir. Apple ile giriş ve anlık bildirim yetkilerini çıkarır |
| `.env` içinde `VM_BUNDLE_ID=com.adin.vulnemobil` | Xcode uygulama kimliği kullanılamıyor derse başka bir kimlik verir. Mac ve iPhone aynı satırı okur |
| `.env` içinde `VM_APPLE_TEAM_ID=ABCDE12345` | Otomatik bulunan yerine bu ekibi kullanır |

Ücretsiz hesapla kurulan uygulama 7 gün sonra açılmaz. Betiği yeniden çalıştırmak süreyi yeniler. Ücretsiz hesap Apple ile girişi ve sunucudan gelen anlık bildirimleri imzalayamaz.
