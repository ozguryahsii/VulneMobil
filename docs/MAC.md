# VulneMobil · Mac

## İlk kullanım

Geliştirme uygulaması açıldığında **Misafir olarak göz at** ile genel kayıtları ve ayrıntıları inceleyebilirsin. **Demo hesabıyla dene** seçeneği kişisel ekranları sentetik verilerle açar. Demo hesabı ve ayarlar aynı bilgisayardaki uygulama profiline kaydedilir. Gerçek veri girmeyin.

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

API derlemesi sentetik CVE kimliği içerirse durur. Tarayıcı onayı ve Mac bildirim işlemleri için API 1.4.0 gereklidir. Mac uygulaması açıkken sunucudan teslim edilebilir uyarılar alınır. Pencere kapalıyken arka planda çalışan bir bildirim servisi bulunmaz. Oturum anahtarı macOS Keychain üzerinden korunur. Yerel demo kimliği ve herkese açık akış için kalıcı tarayıcı deposu kullanılır.

## Testler

Arayüz testi için Chromium veya Google Chrome gerekir. CHROMIUM değişkenine çalıştırılabilir dosya yolunu verin. Test yalnız yerel geçici HTTP sunucusunu kullanır.

```sh
CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm test
```

Mac desktop iş akışının doğruladığı adımlar .github/workflows/mac.yml içinde, gerçek pencere testi native.mjs içinde bulunur. Ekran görüntülerini içeren arayüz testleri smoke.mjs içindedir. Chromium görüntüleri gerçek macOS penceresinin kanıtı değildir.
