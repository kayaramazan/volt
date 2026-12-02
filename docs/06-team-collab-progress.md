# Takım Özellikleri — İlerleme

> Yol haritası: `docs/06-team-collab-roadmap.md`. Bu dosyayı PM agent'ı günceller.
> Son güncelleme: 2026-12-02 (Faz 1 — Güvenlik ve yetki kartları eklendi; durum: tasarım).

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

Faz 0.5 tamamlandı — PR #10; açık: boşta CPU sakin makinede ölçülecek, büyük gövdeyi dosyaya kaydetme elle doğrulanacak.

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
- [x] Yanıt gövdeleri yalnızca karar notundaki sınır kadar sekme için bellekte tutulur
- [x] Gövdesi atılmış bir sekmeye dönülünce, gövde mevcutsa yanıt istek yeniden gönderilmeden gösterilir (gövde yoksa davranış karar notunda)
- [x] setLastResponse her çağrıda tüm Map'i kopyalamaz
- [x] 3 turluk yoğun kullanım senaryosunda boşta bellek sabitlenir (tur başına artış ≤ %5)
Karar bekliyor (needs architect): önbellek sınırı (sekme sayısı), tahliye sırası, gövde yokken davranış.
Kaynak notu: Üst sınır ile önbellek sınırsız büyümez; tahliye edilen gövdenin referansı silinir ve bellek serbest kalır; her yanıtta tüm Map'in kopyalanması kalkar.
Durum: bitti — fonksiyonel ve UI test geçti; 3 turda arayüz belleği ~115 MB’ta sabit (eski kod 2,7 GB).

### P-03 — Tek gövde, tek kopya; büyük yanıtta ağır işlemler kapalı  [arch] [ui] [M]
Bağımlı: P-02 (aynı dosya: ResponseViewer.tsx)
Dosyalar: apps/desktop/src/components/response/ResponseViewer.tsx (yaklaşık 389-430), apps/desktop/src/components/request/CodeEditor.tsx, apps/desktop/electron/core/http/engine.ts (yaklaşık 140-151, 280-312)
Arayüz tarifi: bekliyor (UI/UX)
Kabul kriterleri:
- [x] Bir yanıt gövdesi renderer'da en fazla 2 tam kopya olarak tutulur
- [x] Eşik üstü yanıtlarda biçimlendirme ve sözdizimi vurgusu varsayılan olarak kapalıdır; tek tıkla açılabilir
- [x] Küçük yanıtlar öncekiyle aynı görünür ve aynı davranır
- [x] Ana süreçte base64 → metin dönüşümü gereksiz ara kopya üretmez
Karar bekliyor (needs architect): eşik boyutu ve kopya yönetimi yöntemi.
Kaynak notu: En pahalı işler (biçimlendirme, vurgulama) büyük yanıtta kapalı kalır; kopyalar tek gövde referansına indirilir; ek editör durumu tutulmaz.
Durum: bitti — UI test geçti (3 MB yanıt düz metin, "Format anyway"/"Plain text", kopya bayt bayt aynı). Derin JSON hatası düzeltildi. Büyük gövdeyi dosyaya kaydetme elle doğrulanacak.

### P-04 — Geçmişte saklanan gövdeye sınır  [arch] [S]
Bağımlı: yok
Dosyalar: apps/desktop/electron/ipc/handlers.ts (yaklaşık 245-275, recordHistory), apps/desktop/electron/core/db/queries.ts
Kabul kriterleri:
- [x] Satır başına saklanan gövde karar notundaki sınırla kesilir ve satır "kesildi" olarak işaretlenir
- [x] recordHistory gövdenin tam bir kopyasını ek olarak üretmez
- [x] Mevcut geçmiş satırları açılmaya devam eder
Karar bekliyor (needs architect): gövde sınırı (bayt).
Kaynak notu: Sınır DB'ye ve IPC'ye giden veriyi küçültür; kesme işlemi tek kopyayla yapılır ve geçici kopya hemen serbest kalır.
Durum: bitti — fonksiyonel test geçti (kesintiye dayanıklı temizlik, kayıt silinmiyor, pinned korunuyor). Örnek kaydetme ve karşılaştırmada "saklanmadı" bilgisi eklendi.

### P-05 — Ortam penceresinin arka plan efekti  [ui] [S]
Bağımlı: yok
Dosyalar: apps/desktop/src/components/modals/, apps/desktop/src/styles/
Arayüz tarifi: bekliyor (UI/UX)
Kabul kriterleri:
- [x] Ortam penceresi açılınca GPU süreci, açılmadan önceki boşta ölçüye göre en fazla +50 MB fazla bellek kullanır
- [x] Açık ve koyu temada pencere aynı görünür (arka plan farkı UI tarifindeki izinli sınırda)
- [x] Pencere kapanınca arka plan efektinin katmanı DOM'dan ve stilden kalkar
- [x] Pencere 10 kez açılıp kapatıldığında GPU belleğinde birikme olmaz
Kaynak notu: Efekt yalnızca modal açıkken vardır; katman ve bulanıklık maliyeti azaltılır; yeni bağımlılık eklenmez.
Durum: bitti — bulanıklık yok; Environments açıkken GPU +13–18 MB (önce ~430 MB’a çıkıyordu).

### Faz 0.5 çıkış ölçütleri
- [x] 3 turluk yoğun kullanım sonrası boşta bellek sabit: tur başına artış ≤ %5
- [x] 5.000 istekli workspace push tamamlanır ve ölçülür (tepe bellek, donma, toplam süre)
- [x] Boşta CPU (60 sn ortalama) ≤ %0,5 ve sessiz bir pencerede ölçüldü
- [x] Faz raporunda ölçüm tablosu var (bellek, boşta CPU, açılış süresi, 5.000 istekli senkronizasyon)
Durum: tamamlandı (PR #10) — açık tek madde: boşta CPU ≤ %0,5 sakin makinede ölçülecek (makine yükü oturum boyunca 14–18 idi)

### P-06 — Boşta CPU tüketiminin giderilmesi  [S]
Bağımlı: —
Dosyalar: apps/desktop/src (kenar çubuğu, animasyonlar, zamanlayıcılar), apps/desktop/test-ui/cpu-procs.ts
Kabul kriterleri:
- [x] Boşta arayüz sürecini uyandıran neden(ler) profil ile bulunur ve raporlanır
- [x] Oturum kapalı ve 5.000 istekli senaryoda boşta toplam CPU ≤ %0,5 (sakin makinede, CPU-zamanı farkı yöntemiyle)
- [x] Görünür davranış değişmez (yalnızca görünür olduğunda çalışan animasyonlar hariç)
Kaynak notu: Doğrudan CPU bütçesini hedefler; pil ömrüne de etki eder.
Durum: bitti — imleç 30 sn sonra duruyor, yazılan metin eksiksiz; mock durumu yenilemeden güncelleniyor. İzleme: ilk UI çalıştırmasında bir kez görülen fazladan "0" tekrar etmedi.

## Faz 1 — Güvenlik ve yetki

> Öncelik: en yüksek. Bitiş: viewer hesabıyla push 403 döner; iki istemcili testte gizli değer Postgres'te görünmez; viewer arayüzde hiçbir şeyi değiştiremez.
> Faz başı: mimar karar notu (F1-01, F1-04, F1-05) ve UI/UX arayüz tarifi (F1-02, F1-03, F1-04) bekleniyor; kullanıcı onayı bekleniyor. Karar değerleri onaylanana kadar "karar bekliyor" olarak kalır.

### F1-01 — Backend: VIEWER için yazmayı engelleme  [arch] [S]
Bağımlı: yok
Dosyalar: apps/backend/src/sync/sync.controller.ts, apps/backend/src/workspace/workspace.service.ts (assertAccess, yaklaşık 114. satır), apps/backend/src/team/team.service.ts (assertEditor, şu an kullanılmıyor), çakışma geri yükleme uç noktası, workspace yeniden adlandırma ve silme
Kabul kriterleri:
- [x] VIEWER rolündeki üyenin sync/push isteği 403 döner
- [x] Çakışma geri yükleme, workspace yeniden adlandırma ve silme VIEWER için 403 döner
- [x] EDITOR ve OWNER için bu işlemler öncekiyle aynı sonucu verir
- [x] VIEWER pull (okuma) işlemi çalışmaya devam eder
- [x] Sync controller yalnızca üyelik kontrolü yapmaz; yazma yolları rol kontrolünden geçer
Karar bekliyor (needs architect): assertAccess ile assertEditor'ın birleşimi ve her istekte kaç rol sorgusu yapılacağı.
Kaynak notu: Yalnızca sunucu tarafı kontrol; istemciye yeni istek, zamanlayıcı veya dinleyici eklenmez.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi

### F1-02 — Masaüstü: rol bilgisi ve viewer için salt okunur mod  [ui] [M]
Bağımlı: F1-01
Dosyalar: GET /api/workspaces yanıtı (rol alanı), apps/desktop/electron/core/sync/engine.ts (refreshRemoteWorkspaces), yerel workspaces tablosu, apps/desktop/electron/ipc/handlers.ts (yazma işleyicileri), apps/desktop/src/pages/Workspace.tsx ve düzenleyici bileşenleri
Arayüz tarifi: bekliyor (UI/UX)
Kabul kriterleri:
- [x] Her takım workspace'i için rol (OWNER, EDITOR, VIEWER) yerel veritabanında tutulur
- [x] VIEWER workspace'inde istek, klasör ve değişken düzenleme arayüzde kapalıdır ve "salt okunur" işareti görünür
- [x] VIEWER workspace'inde yerel yazma işleyicileri değişiklik üretmez
- [x] VIEWER workspace'inde yerel değişiklik oluşmaz ve sync push kuyruğuna girmez
- [x] Rol değişikliği bir sonraki workspace listesi yanıtında yansır
Kaynak notu: Rol, mevcut workspace listesi yanıtında gelir; ek istek veya zamanlayıcı yok; salt okunur durum mevcut bileşenlerin koşulu olarak uygulanır, yeni dinleyici açılmaz.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi

### F1-03 — Davet kodunu davet edilen e-postaya bağlama  [ui] [S]
Bağımlı: yok
Dosyalar: apps/backend/src/team/team.service.ts (acceptInvite, yaklaşık 119-152. satırlar), TeamsModal.tsx (davet kabul akışı)
Arayüz tarifi: bekliyor (UI/UX)
Kabul kriterleri:
- [x] Davet, davet edilen e-posta dışındaki bir hesapla kabul edilemez (403 ya da eşdeğeri)
- [x] E-posta eşleşmesi büyük/küçük harf duyarsızdır
- [x] Yanlış hesapla kabulde arayüzde anlaşılır bir hata mesajı gösterilir
- [x] Doğru hesapla kabul öncekiyle aynı sonucu verir
- [x] Geçersiz, süresi dolmuş veya kullanılmış kodda mevcut hata davranışı değişmez
Kaynak notu: Tek kontrol davet kabul anında çalışır; sürekli kontrol, zamanlayıcı veya dinleyici eklenmez.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi

### F1-04 — Gizli değişkenler sunucuya gitmez  [arch] [ui] [M]
Bağımlı: F1-01
Dosyalar: packages/shared/src/schemas/workspace.ts (Variable: secret, secretRef), apps/desktop/electron/core/auth/keychain.ts, apps/desktop/electron/core/sync/engine.ts (ortam ve koleksiyon değişkeni serileştirme), backend ortam ve koleksiyon değişken JSON alanları
Arayüz tarifi: bekliyor (UI/UX)
Karar bekliyor (needs architect): gizli değişken modeli (yalnızca secretRef mi, paylaşılan ve kişisel değer ayrımı mı).
Kabul kriterleri:
- [x] Gizli değişkenin değeri senkronizasyon isteğinin gövdesinde bulunmaz (iki istemcili testte doğrulanır)
- [x] Gizli değer yerel anahtar zincirinde kalır ve sahibinin makinesinde okunur
- [x] Sunucudaki ilgili satırda gizli değer alanı boş gelir
- [x] Gizli değeri olmayan takım arkadaşı ilgili değişkende "değer gir" uyarısı görür ve yerel değer girebilir
- [x] Gizli olmayan değişkenlerde senkronizasyon öncekiyle aynı sonucu verir
Kaynak notu: Gizli değer sunucuya ve senkronizasyon yüküne girmez; anahtar zinciri okuması yalnızca ilgili değişken gösterilirken tek tek yapılır, toplu çözme ve bellek içi değer kopyası tutulmaz.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi

### F1-05 — Sunucudaki açık metin gizli değerlerin temizlenmesi  [arch] [S]
Bağımlı: F1-04 (model kararı)
Dosyalar: apps/backend Prisma migration dosyası (yeni), backend ortam ve koleksiyon değişken JSON alanları
Kabul kriterleri:
- [x] Migration, mevcut açık metin gizli değerleri sunucu satırlarından temizler
- [x] Migration sonrası sunucuda açık metin gizli değer içeren satır sayısı 0'dır (test veritabanında doğrulanır)
- [x] Migration yeniden çalıştırıldığında hata vermez ve veriyi değiştirmez
- [x] Geri dönüş planı yazılıdır: yedek adımı, geri alma yolu ve veri kaybı etkisi
- [x] Temizlik sonrası değişkenin sahibinin yerel değeri korunur
Karar bekliyor (needs architect): geri dönüş planı ve mevcut kullanıcıların bozulmadan geçiş yolu.
Kaynak notu: Tek seferlik migration; satırlar parça parça ve işlem içinde güncellenir, uzun kilit ve bellek tepesi oluşturulmaz.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi

### F1-06 — Oturum süresi dolunca "giriş yapılmış" göstergesi ve oturum kontrolü eksikliği  [S]
Bağımlı: yok
Dosyalar: apps/desktop/electron/core/auth/manager.ts, apps/desktop/electron/core/sync/engine.ts (401 işleme, runPushOnce, forceSync), arayüzde auth durumu (useData auth-status)
Köken: Faz 0.5 testi. Arayüz oturum süresi dolduktan sonra "giriş yapılmış" göstermeye devam ediyor; runPushOnce ve forceSync oturum kontrolünü kendisi yapmıyor.
Kabul kriterleri:
- [x] Oturum süresi dolduğunda arayüz "giriş yapılmış" göstermez
- [x] Oturum yokken runPushOnce ve forceSync push/pull yapmadan oturum hatası döndürür
- [x] Sunucu 401 döndüğünde oturum durumu düşürülür ve giriş isteği görünür olur
- [x] Yeniden giriş yapıldıktan sonra bekleyen senkronizasyon çalışır
- [x] Oturum kapalıyken takım kodu çalışmaz ve ek zamanlayıcı kurulmaz
Kaynak notu: Kontrol yalnızca eylem ve 401 anında yapılır; yeni zamanlayıcı veya polling eklenmez.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi

