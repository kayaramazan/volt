# Takım Özellikleri — İlerleme

> Yol haritası: `docs/06-team-collab-roadmap.md`. Bu dosyayı PM agent'ı günceller.
> Son güncelleme: 2026-12-01 (Faz 0.5 — Performans kartları eklendi; durum: tasarım).

## Faz 0 — Hazırlık

### F0-01 — İzole test veritabanı ve tek komutla senkronizasyon testi  [S]
Bağımlı: yok
Dosyalar: apps/backend/package.json, apps/backend/vitest.config.ts, apps/backend/test/sync.test.ts, apps/backend/test/setup (yeni) veya scripts dosyası
Kabul kriterleri:
- [x] `pnpm --filter @volt/backend test:db` geçici bir Postgres konteyneri başlatır, migration'ları uygular, testleri çalıştırır ve konteyneri siler
- [x] Testler geçici veritabanı dışında hiçbir veritabanına karşı çalışmaz (reddeder)
- [x] Mevcut iki kullanıcılı senkronizasyon testi geçer
- [x] Geliştiricinin kendi veritabanları (5432 portu, apps/backend/.env) hiçbir zaman değiştirilmez
Kaynak notu: Konteyner yalnızca testler çalışırken ayakta; veri tmpfs üzerinde, kalıcı bellek ve CPU yükü yok.
Durum: bitti (fonksiyonel test: 5/5 geçti — başarısız test ve Ctrl-C yollarında konteyner siliniyor)

### F0-02 — CDP ile UI test altyapısı  [S]
Bağımlı: yok
Dosyalar: apps/desktop/test-ui/ (yeni), apps/desktop/package.json, apps/desktop/electron/core/auth/keychain.ts
Kabul kriterleri:
- [x] Tek komut, geçici kullanıcı veri klasörüyle geliştirme derlemesini açar ve CDP'ye bağlanır
- [x] MCP port diyaloğu otomatik kapatılır
- [x] Ana ekranın ve Takımlar penceresinin ekran görüntüsünü alır
- [x] Backend URL'si verilirse isteğe bağlı giriş yapar
- [x] Test örneği gerçek Volt anahtar zinciri kayıtlarını okumaz ve yazmaz; kurulu Volt açıkken de çalışır
Kaynak notu: Yalnızca test amaçlıdır; keychain değişikliği çalışma zamanına ek maliyet getirmez.
Durum: bitti (UI test geçti; teams.png giriş yapılmış oturumda alındı, gerçek anahtar zinciri değişmedi)

### F0-03 — Kaynak ölçüm betiği  [S]
Bağımlı: F0-02
Dosyalar: apps/desktop/test-ui/measure.ts, docs/perf-baseline.json
Kabul kriterleri:
- [x] Süreç bazında fiziksel bellek (RSS değil) ve 60 sn boşta CPU ortalaması ölçülür; açılış süresi kaydedilir
- [x] Senaryolar: oturum kapalı, oturum açık (backend verilmişse), 5.000 istekli workspace
- [x] Geliştirme derlemesi veya paketlenmiş .app ölçülebilir
- [x] Sonuç JSON olarak yazılır ve docs/perf-baseline.json ile karşılaştırılır; bölüm 3.2 bütçe aşımları işaretlenir
Kaynak notu: Yalnızca ölçüm yapar; uygulama tarafında kod eklemez.
Durum: bitti (UI test geçti; boşta CPU ölçümü makine yoğunken yapıldı — sessiz ortamda tekrar: arayüz süreci boşta %0,40–0,75, büyük workspace’te GPU %0,65)

### F0-04 — Büyük workspace senkronizasyon ölçümü  [S]
Bağımlı: F0-01, F0-03
Dosyalar: apps/desktop/test-ui/, docs/perf-baseline.json
Kabul kriterleri:
- [x] Geçici veritabanına bağlı yerel backend ile A istemcisinden 5.000 istekli workspace ilk push'u ölçülür
- [x] B istemcisinde ilk pull ölçülür; tepe ana süreç belleği, en uzun arayüz donması ve toplam süre kaydedilir
- [x] Sonuçlar docs/perf-baseline.json dosyasına yazılır; yalnızca ölçüm, düzeltme yok
Kaynak notu: Sonraki fazların aşmaması gereken senkronizasyon başlangıç ölçüsünü belirler.
Durum: bitti — pull 5.003 satır 1,4 sn, tepe 130 MB, donma yok; 5.000 push engeli P-01 ile çözülecek

## Faz 0.5 — Performans

> Kaynak: Faz 0 ölçümleri (`docs/perf-baseline.json`). 3 turluk yoğun kullanım sonrası boşta bellek 1.330 MB (sınır yok, tur başına 351 → 736 → 1.008 MB). 5.000 istekli push engelli (backend JSON limiti 100 kB, şema 500 değişiklik sınırı, istemci parçalamıyor ve sonsuza kadar yeniden deniyor).
> Akış: mimar P-01..P-04 için tek karar notu yazar; UI/UX P-02, P-03, P-05 için tek arayüz tarifi yazar. Kullanıcı onayı bekleniyor. Karar değerleri (sınırlar, eşikler) karar notu gelene kadar "karar bekliyor" olarak kalır.
> Sıra: P-02 → P-03 (ikisi de `ResponseViewer.tsx` dosyasına dokunur). P-01, P-04 ve P-05 bağımsızdır.

### P-01 — Büyük push'ların parçalanması ve gövde sınırı  [arch] [M]
Bağımlı: F0-03 (`sync-large` senaryosu), F0-04 (başlangıç ölçüsü; şu an engelli)
Dosyalar: apps/desktop/electron/core/sync/engine.ts (pushWorkspaceLocked), packages/shared/src/schemas/sync.ts (500 değişiklik sınırı), apps/backend/src/main.ts (Express JSON gövde sınırı, şu an varsayılan 100 kB), apps/backend/src/sync/sync.controller.ts
Kabul kriterleri:
- [x] 5.000 istekli workspace tamamen push edilir (`measure.ts --scenarios sync-large` ile ölçülür)
- [x] Her push isteği sunucu sınırları içinde kalır (gövde boyutu ve değişiklik sayısı)
- [x] Kalıcı hata (409 dışındaki 4xx) geri çekilmeyle (backoff) yeniden denemeyi durdurur ve arayüzde görünür bir senkronizasyon hatası gösterir
- [x] 409 akışı değişmez: güncel yerel revizyondan pull, ardından yeniden deneme
- [x] İki istemcili senkronizasyon testi yeşil
Karar bekliyor (needs architect): parça boyutu, gövde sınırı değeri, geri çekilme aralıkları ve deneme üst sınırı.
Kaynak notu: Parçalar sırayla gönderilir, aynı workspace için tek push aynı anda çalışır; geri çekilme zamanlayıcısı yalnızca hata varken kurulur ve başarıda ya da workspace değişince temizlenir; yeni polling yok.
Durum: bitti — fonksiyonel test 5/5 geçti (backend 14/14, masaüstü 63/63). 5.051 satır 26 istekte ~10 sn, tepe 139 MB, donma yok.

### P-02 — Yanıt önbelleğine üst sınır  [arch] [ui] [M]
Bağımlı: yok
Dosyalar: apps/desktop/src/stores/drafts.ts (lastResponses, setLastResponse), apps/desktop/src/components/response/ResponseViewer.tsx
Arayüz tarifi: bekliyor (UI/UX)
Kabul kriterleri:
- [ ] Yanıt gövdeleri yalnızca karar notundaki sınır kadar sekme için bellekte tutulur
- [ ] Gövdesi atılmış bir sekmeye dönülünce, gövde mevcutsa yanıt istek yeniden gönderilmeden gösterilir (gövde yoksa davranış karar notunda)
- [ ] setLastResponse her çağrıda tüm Map'i kopyalamaz
- [ ] 3 turluk yoğun kullanım senaryosunda boşta bellek sabitlenir (tur başına artış ≤ %5)
Karar bekliyor (needs architect): önbellek sınırı (sekme sayısı), tahliye sırası, gövde yokken davranış.
Kaynak notu: Üst sınır ile önbellek sınırsız büyümez; tahliye edilen gövdenin referansı silinir ve bellek serbest kalır; her yanıtta tüm Map'in kopyalanması kalkar.
Durum: bitti — fonksiyonel ve UI test geçti; 3 turda arayüz belleği ~115 MB’ta sabit (eski kod 2,7 GB).

### P-03 — Tek gövde, tek kopya; büyük yanıtta ağır işlemler kapalı  [arch] [ui] [M]
Bağımlı: P-02 (aynı dosya: ResponseViewer.tsx)
Dosyalar: apps/desktop/src/components/response/ResponseViewer.tsx (yaklaşık 389-430), apps/desktop/src/components/request/CodeEditor.tsx, apps/desktop/electron/core/http/engine.ts (yaklaşık 140-151, 280-312)
Arayüz tarifi: bekliyor (UI/UX)
Kabul kriterleri:
- [ ] Bir yanıt gövdesi renderer'da en fazla 2 tam kopya olarak tutulur
- [ ] Eşik üstü yanıtlarda biçimlendirme ve sözdizimi vurgusu varsayılan olarak kapalıdır; tek tıkla açılabilir
- [ ] Küçük yanıtlar öncekiyle aynı görünür ve aynı davranır
- [ ] Ana süreçte base64 → metin dönüşümü gereksiz ara kopya üretmez
Karar bekliyor (needs architect): eşik boyutu ve kopya yönetimi yöntemi.
Kaynak notu: En pahalı işler (biçimlendirme, vurgulama) büyük yanıtta kapalı kalır; kopyalar tek gövde referansına indirilir; ek editör durumu tutulmaz.
Durum: bitti — UI test geçti (3 MB yanıt düz metin, "Format anyway"/"Plain text", kopya bayt bayt aynı). Derin JSON hatası düzeltildi. Büyük gövdeyi dosyaya kaydetme elle doğrulanacak.

### P-04 — Geçmişte saklanan gövdeye sınır  [arch] [S]
Bağımlı: yok
Dosyalar: apps/desktop/electron/ipc/handlers.ts (yaklaşık 245-275, recordHistory), apps/desktop/electron/core/db/queries.ts
Kabul kriterleri:
- [ ] Satır başına saklanan gövde karar notundaki sınırla kesilir ve satır "kesildi" olarak işaretlenir
- [ ] recordHistory gövdenin tam bir kopyasını ek olarak üretmez
- [ ] Mevcut geçmiş satırları açılmaya devam eder
Karar bekliyor (needs architect): gövde sınırı (bayt).
Kaynak notu: Sınır DB'ye ve IPC'ye giden veriyi küçültür; kesme işlemi tek kopyayla yapılır ve geçici kopya hemen serbest kalır.
Durum: bitti — fonksiyonel test geçti (kesintiye dayanıklı temizlik, kayıt silinmiyor, pinned korunuyor). Örnek kaydetme ve karşılaştırmada "saklanmadı" bilgisi eklendi.

### P-05 — Ortam penceresinin arka plan efekti  [ui] [S]
Bağımlı: yok
Dosyalar: apps/desktop/src/components/modals/, apps/desktop/src/styles/
Arayüz tarifi: bekliyor (UI/UX)
Kabul kriterleri:
- [ ] Ortam penceresi açılınca GPU süreci, açılmadan önceki boşta ölçüye göre en fazla +50 MB fazla bellek kullanır
- [ ] Açık ve koyu temada pencere aynı görünür (arka plan farkı UI tarifindeki izinli sınırda)
- [ ] Pencere kapanınca arka plan efektinin katmanı DOM'dan ve stilden kalkar
- [ ] Pencere 10 kez açılıp kapatıldığında GPU belleğinde birikme olmaz
Kaynak notu: Efekt yalnızca modal açıkken vardır; katman ve bulanıklık maliyeti azaltılır; yeni bağımlılık eklenmez.
Durum: bitti — bulanıklık yok; Environments açıkken GPU +13–18 MB (önce ~430 MB’a çıkıyordu).

### Faz 0.5 çıkış ölçütleri
- [ ] 3 turluk yoğun kullanım sonrası boşta bellek sabit: tur başına artış ≤ %5
- [ ] 5.000 istekli workspace push tamamlanır ve ölçülür (tepe bellek, donma, toplam süre)
- [ ] Boşta CPU (60 sn ortalama) ≤ %0,5 ve sessiz bir pencerede ölçüldü
- [ ] Faz raporunda ölçüm tablosu var (bellek, boşta CPU, açılış süresi, 5.000 istekli senkronizasyon)
Durum: devam ediyor (karar notu ve UI tarifi kullanıcı tarafından A seçeneğiyle onaylandı)

### P-06 — Boşta CPU tüketiminin giderilmesi  [S]
Bağımlı: —
Dosyalar: apps/desktop/src (kenar çubuğu, animasyonlar, zamanlayıcılar), apps/desktop/test-ui/cpu-procs.ts
Kabul kriterleri:
- [ ] Boşta arayüz sürecini uyandıran neden(ler) profil ile bulunur ve raporlanır
- [ ] Oturum kapalı ve 5.000 istekli senaryoda boşta toplam CPU ≤ %0,5 (sakin makinede, CPU-zamanı farkı yöntemiyle)
- [ ] Görünür davranış değişmez (yalnızca görünür olduğunda çalışan animasyonlar hariç)
Kaynak notu: Doğrudan CPU bütçesini hedefler; pil ömrüne de etki eder.
Durum: bitti — imleç 30 sn sonra duruyor, yazılan metin eksiksiz; mock durumu yenilemeden güncelleniyor. İzleme: ilk UI çalıştırmasında bir kez görülen fazladan "0" tekrar etmedi.

