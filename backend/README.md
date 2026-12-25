# VulneMobil sunucusu

FastAPI, PostgreSQL 14+, isteğe bağlı Celery ve Redis. Sözleşme [contracts/openapi.yaml](../contracts/openapi.yaml), API 1.12.0.

Mac'te denemek için bu dizinde bir şey kurman gerekmez. `scripts/mac.sh` sunucuyu PostgreSQL ile birlikte uygulamanın içine koyar.

## Geliştirme

[uv](https://docs.astral.sh/uv/) ve boş bir PostgreSQL yeterli. Testler verilen veritabanını silip yeniden oluşturur.

```sh
uv sync
VM_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/vm_test uv run pytest
uv run ruff check
```

Elle çalıştırma:

```sh
export VM_ENV=test VM_FAKE_IDENTITY=1 VM_PUBLIC_ORIGIN=http://127.0.0.1:8787
export VM_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/vm
uv run python -m vm.cli migrate
uv run uvicorn vm.app:app --port 8787
uv run python -m vm.cli worker          # Redis olmadan bütün zamanlanmış işler
# veya: uv run celery -A vm.tasks worker -B
```

| Komut (`python -m vm.cli …`) | İş |
|---|---|
| `migrate`, `migrate --to 0` | Şemayı kurar, geri alır. Geri alma bütün veriyi siler |
| `sync cve`, `kev`, `epss`, `nvd`, `releases` | Bir kaynağı hemen eşitler |
| `backfill ARŞİV` | Elle indirilmiş cvelistV5 arşivini tek seferde yükler. `VM_HISTORY_DIR` verilmişse gerekmez |
| `reassess` | Eşleştirme kuralı değişince bütün envanterlerin bulgularını yeniden hesaplar. Bildirim göndermez, artık geçersiz uyarıları kaldırır |
| `status` | Kaynak gecikmesi, bekleyen ve başarısız işler |
| `retry-failed` | Denemesi biten işleri yeniden kuyruğa alır |
| `confirm-exploitation CVE URL ZAMAN` | Üreticinin aktif istismar bildirimini kaydeder |
| `demo ADIM` | Kurgusal kayıt. Yalnız `VM_ENV=test` |

## Ayarlar

Gizli değerler dosyada durur, değişken yalnız dosya yolunu taşır.

| Değişken | Anlamı |
|---|---|
| `VM_ENV` | `production` (varsayılan) veya `test` |
| `VM_DATABASE_URL`, `VM_REDIS_URL` | Redis yalnız Celery için |
| `VM_PUBLIC_ORIGIN` | `/v1` olmadan kök adres. Üretimde HTTPS şart |
| `VM_FAKE_IDENTITY`, `VM_PAIRING_CODE` | Test hesapları. Üretimde sunucu açılmayı reddeder |
| `VM_APPLE_AUDIENCES`, `VM_APPLE_SERVICE_ID`, `VM_APPLE_TEAM_ID`, `VM_APPLE_KEY_ID`, `VM_APPLE_KEY_FILE` | Apple ile giriş |
| `VM_GOOGLE_AUDIENCES`, `VM_GOOGLE_WEB_CLIENT_ID`, `VM_GOOGLE_WEB_CLIENT_SECRET_FILE` | Google ile giriş |
| `VM_PUSH`, `VM_APNS_KEY_FILE`, `VM_APNS_KEY_ID`, `VM_APNS_TEAM_ID`, `VM_APNS_TOPIC` | `VM_PUSH=off` varsayılan |
| `VM_PUSH_TEST_DEVICES` | Üretim dışında yalnız bu cihazlara gönderilir |
| `VM_HISTORY_DIR` | Çalışma klasörü. Verilirse bütün CVE geçmişi arka planda yüklenir |
| `VM_HISTORY_SECONDS` | Geçmiş yüklemesi bu kadar saniye çalışır, sonra 10 saniye bekler. Varsayılan 2 |
| `VM_NVD_API_KEY_FILE`, `VM_BOOTSTRAP_HOURS`, `VM_DEFAULT_TIMEZONE` | İsteğe bağlı |

## Geçmişin yüklenmesi

Günlük cvelistV5 arşivi (710 MB) parça parça iner, en yeni kayıttan eskiye doğru işlenir ve silinir. Konum kayıtlarla aynı işlemde saklanır, bu yüzden yeniden başlatma kaldığı yerden sürer. Sonra NVD, puanı olmayan eski kayıtların puanını tamamlar. Bu adımlar uyarı üretmez. Sunucu, delta günlüğünün yetişemeyeceği kadar uzun kapalı kalırsa aynı yol aradaki boşluğu kapatır.

## Başka uygulamalarla paylaşılan sunucu

[deploy/compose.yaml](../deploy/compose.yaml) veritabanı, API ve arka plan işlerini sabit sınırlarla çalıştırır. Docker kurulu bir sunucuda `deploy/install.sh` önce bakar, `--install` verilirse kurar:

```sh
cd deploy
./install.sh                              # yalnız bakar, hiçbir şey değiştirmez
./install.sh --install api.example.com    # kurar veya günceller
```

Paket kurmaz, güvenlik duvarına ve başka uygulamalara dokunmaz. Veritabanı parolasını sunucuda üretir, `deploy/server.env` dosyasını yalnız root okur.

| Servis | Bellek sınırı | İşlemci sınırı | Yoğunlukta payı (varsayılan 1024) |
|---|---|---|---|
| Veritabanı | 1 GB | 0,5 çekirdek | 256 |
| API | 384 MB | 0,5 çekirdek | 512 |
| Arka plan işleri | 384 MB | 0,25 çekirdek | 128, ayrıca en düşük işlem önceliği |
| HTTPS (Caddy) | 128 MB | 0,25 çekirdek | 512 |

Dışarıya yalnız 443 açılır. Sertifikayı Caddy alır ve yeniler. Sunucuda 443'ü kullanan başka bir web sunucusu varsa Caddy başlamaz, o sunucu `127.0.0.1:8787` adresine yönlendirmeli. Ziyaretçinin gönderdiği `X-Forwarded-For` başlığını kendi değeriyle değiştirmeli.

### Yedek

```sh
cd deploy
./backup.sh --install   # her gün 02:55'te (sunucu saati) yedek alan zamanlayıcıyı kurar
./backup.sh             # şimdi bir yedek alır
./backup.sh --check     # son yedeği geçici bir veritabanına geri yükler ve kayıtları sayar
```

Yedekte yalnız kullanıcı verisi vardır: hesaplar, oturumlar, kurulumlar, planlar, takipler, ayarlar ve bildirimler. Güvenlik açığı kayıtları yoktur, sunucu onları kaynaklarından yeniden indirir. Yeni eklenen bir tablo, `backup.sh` içindeki `skip` listesine yazılmadıkça yedeğe girer.

Yedekler `/opt/vulnemobil-backup` içindedir, yalnız root okur, 7 gün saklanır. Eski yedek ancak yenisi başarılıysa silinir. Son çalışmanın sonucu: `journalctl -u vulnemobil-backup -n 20`. Yedekler aynı sunucuda durur, sunucunun kendisi kaybolursa onlar da kaybolur.

Yedeğe dönmek canlı kullanıcı verisini yedektekiyle değiştirir, açık kayıtlarına dokunmaz. API bu sırada kısa süre durur. Yedekten sonra silinen hesaplar geri gelir, yeniden silinmeleri gerekir:

```sh
cd deploy
./backup.sh --restore /opt/vulnemobil-backup/accounts-TARİH.dump
```

Önceki durum aynı klasöre ayrıca kaydedilir. Yedekteki bir ürün veya CVE veritabanında yoksa hiçbir şey değişmez. Yeni bir sunucuda önce kurulumu yap ve açık kayıtlarının yüklenmesini bekle (yaklaşık 3 saat), sonra yedeğe dön. Kayıtlar tamamken hâlâ eksik varsa `--drop-missing` yalnız o girdileri atlar.

Ölçümler (433.281 CVE, 4 çekirdekli test makinesi):

| Ölçüm | Sonuç |
|---|---|
| Veritabanı | 1,5 GB. Yükleme sırasında arşiv için geçici 1,5 GB daha |
| Tam hızda yükleme | Yaklaşık 11 dakika, yükleyicinin belleği 118 MB |
| Sunucu sınırlarıyla yükleme | Saniyede yaklaşık 45 kayıt, tamamı yaklaşık 3 saat. İlk 10.000 kayıtta ölçüldü |
| Bellek, bu yükleme sırasında | Veritabanı 105 MB, API 51 MB, arka plan işleri 76 MB |
| Günlük EPSS güncellemesi | 40.000 değişen değerde 2 saniye ve 27-44 MB disk yazımı. Önceki tasarım 6 GB yazıyordu |
