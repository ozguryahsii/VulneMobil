# VulneMobil · Claude için proje girişi

Bu depo iPhone ve Mac istemcilerini, ortak API sözleşmesini ve testlerini içerir. Proje sahibi backend ve entegrasyon aşamasının Claude tarafından yürütülmesini istiyor. Kullanıcı bu işi başlattığında [devir belgesini](docs/CLAUDE_HANDOFF.md) ve [test raporunu](docs/TEST_REPORT.md) oku. Claude Code içinde aynı görev `/vulnemobil` komutuyla da çağrılabilir.

## Çalışma sırası

1. Mevcut dalı, değişiklikleri ve varsa backend kodunu incele. İstemci davranışı için başvuru kaynakları [OpenAPI](contracts/openapi.yaml), [karar örnekleri](contracts/rules.json) ve testlerdir. Eski ürün notlarıyla çelişki varsa güncel devir belgesindeki kullanıcı kararlarını uygula.
2. Yerelde çalıştırılabilir sunucuyu ve veri geçişlerini oluştur. Gerçek kimlik bilgileri yoksa yalnız test ortamında sahte sağlayıcı kullan. Üretimde test oturumu açılmamalı. Gerçek anahtarları sohbetten isteme veya depoya yazma.
3. Misafir akışı, iki hesapta veri izolasyonu, kişisel akış ve bildirim kararlarını test et. Masaüstü tarayıcı onayını, iOS sağlayıcı doğrulamasını ve cihaz kaydını ayrı doğrula.
4. Sunucu seçilmedi. Önce yerel testleri tamamla. Genel erişime açma, üretime dağıtma veya gerçek kullanıcılara bildirim gönderme. Doğrulanan sonuçları docs/BACKEND_RETURN.md içinde paylaş. Çalıştırılmayan kontrollere geçti yazma.

İstemcilerdeki tercihler, API sürümü ve açık entegrasyon noktaları için docs/CLAUDE_HANDOFF.md esas alınır. Proje sahibiyle Türkçe iletişim kur.
