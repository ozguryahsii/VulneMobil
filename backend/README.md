# VulneMobil sunucusu

FastAPI, PostgreSQL 14+, isteğe bağlı Celery ve Redis. Sözleşme [contracts/openapi.yaml](../contracts/openapi.yaml), API 1.5.0.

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
| `sync cve`, `kev`, `epss`, `nvd` | Bir kaynağı hemen eşitler |
| `backfill ARŞİV` | cvelistV5 arşivinden geçmişi yükler. Uyarı üretmez |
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
| `VM_NVD_API_KEY_FILE`, `VM_BOOTSTRAP_HOURS`, `VM_DEFAULT_TIMEZONE` | İsteğe bağlı |
