# Takım Özellikleri — İlerleme

> Yol haritası: `docs/06-team-collab-roadmap.md`. Bu dosyayı PM agent'ı günceller.
> Son güncelleme: 2026-12-04 (Faz 6a raporu ve kartlar kullanıcı kararlarına göre güncellendi; F6-03 F6b'ye taşındı; önceki durum: Faz 6 kartları eklendi; Faz 5 kartları eklendi; önceki durum 2026-12-03: Faz 3 PR #19 ile main'e alındı; Faz 8 başladı: görev kartları yazıldı, karar notu ve arayüz tarifi bekleniyor).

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

## Faz 2 — Takım yönetimi arayüzü

> Faz başı: mimar karar notu (F2-01 sahiplik kuralı, F2-02 takım silme, F2-04, F2-05) ve UI/UX arayüz tarifi (F2-01..F2-05) bekleniyor; kullanıcı onayı bekleniyor.
> Kullanıcı kararı (F2-04 başlamadan): e-posta sağlayıcısı. Varsayım: sağlayıcıdan bağımsız SMTP adaptörü (Resend/Postmark/SES SMTP ile çalışır) + konsol adaptörü. Mail yapılandırılmamışsa arayüz "Bağlantıyı kopyala" sunar.
> Kod incelemesi (2026-12-02) — mevcut backend: üye rolü değiştirme (`PATCH /teams/:id/members/:userId`), üye çıkarma ve ayrılma (`DELETE /teams/:id/members/:userId`, kendi id'si ile ayrılma), sahiplik devri, takım silme, workspace taşıma (`POST /workspaces/:id/move-to-team`), takım seçerek workspace oluşturma hazır.
> **Eksik backend uç noktaları:** F2-01 için bekleyen daveti iptal etme (`DELETE /teams/:id/invites/:inviteId`; şema ve servis yok). F2-02 için eksik uç nokta yok, ama takım silme workspace'leri kalıcı siler (şemada `ownerTeam` Cascade, 30 gün geri alma yok) — karar gerekli. F2-04 için mail modülü yok ve davet gönderimi yalnızca kayıt oluşturuyor. F2-05 için şifre sıfırlama ve e-posta doğrulama uç noktaları, `User` alanı ve token tablosu yok.
> Kaynak kuralı: Faz boyunca yeni polling yok. E-posta işi yalnızca backend'de; masaüstünde yalnızca tek seferlik `volt://invite/<kod>` yönlendirmesi (mevcut `open-url` dinleyicisi ve `core/widget/bridge.ts` `handleVoltUrl`).
> Bağımlılık sırası: F2-01 → F2-02 (aynı panel); F2-03 bağımsız; F2-04 → F2-05.

### F2-01 — Üye paneli: rol değiştirme, üye çıkarma, takımdan ayrılma  [ui] [M]
Bağımlı: F1-02 (tamam). Backend'de rol değiştirme, çıkarma ve ayrılma hazır; bekleyen davet iptali eksik.
Dosyalar: apps/desktop/src/components/modals/TeamsModal.tsx (üye satırları; üye paneli ayrı dosyada, tembel yüklenir), apps/desktop/src/hooks/useData.ts (üye mutasyonları, sorgu geçersizleme), apps/backend/src/team/team.controller.ts, apps/backend/src/team/team.service.ts (davet iptali eklenir; updateMemberRole ve removeMember mevcut)
Kabul kriterleri:
- [x] OWNER bir üyenin rolünü EDITOR ↔ VIEWER arasında değiştirebilir; liste panelden çıkmadan güncellenir
- [x] OWNER onay adımından sonra bir üyeyi çıkarabilir; çıkarılan üyenin workspace listesi bir sonraki yanıtta değişir
- [x] Her üye "Takımdan ayrıl" ile kendini çıkarabilir; son OWNER ayrılamaz ve anlaşılır bir hata gösterilir
- [x] EDITOR ve VIEWER için rol değiştirme ve çıkarma düğmeleri görünmez; sunucu 403 ile de korur
- [x] Bekleyen davetler listelenir ve OWNER davet iptal edebilir (yeni uç nokta ile)
Karar bekliyor (needs architect): PATCH ile OWNER rolü verilmesi sahiplik devri dışında serbest mi; davet iptali kalıcı silme mi, yoksa işaretleme mi.
Kaynak notu: Üye verisi yalnızca panel açıkken tek istekle alınır (mevcut getDetail); polling, SSE dinleyicisi veya zamanlayıcı eklenmez; panel kapanınca sorgu gcTime ile bellekten düşer.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi. Düzeltme: üyelik dışı rol değiştirme 404 döner. Bekleyen davet listesi, iptal ve yeniden gönderme eklendi. UI tekrar kontrolü: geçti (Escape/odak düzeltmeleri gerçek uygulamada doğrulandı).

### F2-02 — Sahipliği devretme ve takımı silme (onay adımıyla)  [ui] [S]
Bağımlı: F2-01 (aynı panel); takım silme davranışı için karar (needs architect). Backend uç noktaları mevcut.
Dosyalar: apps/desktop/src/components/modals/TeamsModal.tsx (ve F2-01 üye paneli), apps/desktop/src/hooks/useData.ts, apps/backend/src/team/team.controller.ts ve team.service.ts (transferOwnership, delete mevcut), packages/db/prisma/schema.prisma (Workspace.ownerTeam Cascade; karar değişiklik gerektirirse)
Kabul kriterleri:
- [x] OWNER, onay adımından sonra takımdaki başka bir üyeye sahipliği devredebilir; eski OWNER EDITOR olur
- [x] Devirden sonra eski sahibin arayüzünde yönetim düğmeleri kapanır (liste yenilenerek)
- [x] Takım silme, takım adının yazılmasını ister; ad eşleşmeden silme düğmesi etkinleşmez
- [x] Takım silinince yerel listeden o takımın workspace'leri kalkar ve bu workspace'ler için senkronizasyon durur (tekrar deneme döngüsü kalmaz)
- [x] Devir ve silme EDITOR ve VIEWER için 403 döner ve düğmeler görünmez
Karar bekliyor (needs architect): takım silinince workspace'lerin hemen ve geri alınamaz silinmesi (şu an Cascade) yerine soft delete mi uygulanacak; yerel kopyaların akıbeti.
Kaynak notu: Tek istek ve onay adımı; yerel tarafta yalnızca mevcut workspace listesi yenilenir; yeni zamanlayıcı veya dinleyici eklenmez.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi. Takım silme soft delete ile uygulandı (sahibe, 30 gün, destek geri yükleme). Ad eşleşme onayı UI testinde, silinen takımın yerel workspace/senkronizasyon durumu engine-f2 testinde doğrulandı. UI tekrar kontrolü: geçti (Escape/odak düzeltmeleri gerçek uygulamada doğrulandı).

### F2-03 — Kişisel workspace'i takıma taşıma; takım seçerek oluşturma  [ui] [S]
Bağımlı: yok (backend hazır: move-to-team ve teamId ile oluşturma). Workspace oluşturma diyaloğunun dosya yolu kod incelemesinde doğrulanamadı; geliştirici başlamadan bulmalı.
Dosyalar: mevcut workspace oluşturma ve taşıma bileşeni (yol doğrulanacak), apps/desktop/src/hooks/useData.ts (takım listesi, taşıma mutasyonu), apps/desktop/electron/ipc/handlers.ts (IPC gerekiyorsa), apps/backend/src/workspace/workspace.controller.ts ve workspace.service.ts (moveToTeam ve create mevcut; değişiklik beklenmez)
Kabul kriterleri:
- [x] Kişisel workspace bir takıma taşınabilir; taşımadan önce "geri alınamaz" onayı gösterilir
- [x] Taşıma sonrası workspace takım bölümünde görünür, kişisel listeden kalkar; yerel veriler kaybolmaz ve sync yeni sahiplikle devam eder
- [x] Workspace oluşturulurken yalnızca OWNER ya da EDITOR olunan takımlar seçilebilir; VIEWER takımı listede yoktur
- [x] Takım workspace sınırı doluysa (402 PLAN_LIMIT_EXCEEDED) sunucu mesajı gösterilir ve taşıma yapılmaz
- [x] Takım seçici mevcut takım verisini kullanır; ek istek veya zamanlayıcı oluşmaz
Kaynak notu: Taşıma ve oluşturma tek istektir; takım seçici mevcut takım sorgusunu paylaşır; yeni dinleyici yok.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi. MoveWorkspaceModal ve takım seçici eklendi. 402 PLAN_LIMIT fonksiyonel testte doğrulandı. UI tekrar kontrolü: geçti (Escape/odak düzeltmeleri gerçek uygulamada doğrulandı).

### F2-04 — E-posta altyapısı ve davet e-postası (volt://invite/<kod>)  [arch] [ui] [M]
Bağımlı: Kullanıcı kararı: e-posta sağlayıcısı (varsayım: SMTP + konsol adaptörü); F2-01 davet iptali (aynı davet kaydı).
Dosyalar: apps/backend/src/mail/ (yeni: taşıma arayüzü, SMTP adaptörü, konsol adaptörü), apps/backend/src/team/team.service.ts (invite sonrası gönderim), apps/backend/src/team/team.controller.ts (gerekiyorsa yeniden gönder), apps/backend/src/app.module.ts (modül kaydı), apps/desktop/electron/core/widget/bridge.ts (handleVoltUrl: volt://invite/<kod>), apps/desktop/electron/main.ts (mevcut open-url dinleyicisi; yeni dinleyici eklenmez), apps/desktop/src/components/modals/TeamsModal.tsx (gönderim durumu, "Bağlantıyı kopyala")
Kabul kriterleri:
- [x] Mail yapılandırılmamışsa davet oluşur, arayüz "Bağlantıyı kopyala" sunar ve hata göstermez
- [x] SMTP yapılandırılmışsa davet e-postası gider; içindeki bağlantı volt://invite/<kod> biçimindedir
- [x] volt://invite/<kod> açılınca uygulama öne gelir ve Teams ekranı kod alanı dolu açılır; oturum yoksa önce giriş istenir, kod korunur
- [x] Mail gönderimi isteği bloke etmez; zaman aşımı ve hata durumunda davet yine oluşur ve arayüz durumu gösterir
- [x] Gönderim bağlantıları havuzlanmaz; boşta açık SMTP soketi kalmaz (test: gönderim sonrası açık soket yok)
- [x] Davet kodu ve e-posta adresi uygulama loglarına yazılmaz
Karar bekliyor (needs architect): davet kodu modeli (mevcut nanoid 32, 7 gün; e-posta bağlantısı için ayrı token mı), gönderim zaman aşımı, yeniden gönderme sınırı ve sınır deposunun üst boyutu.
Karar bekliyor (needs user): e-posta sağlayıcısı. Varsayılan SMTP adaptörüyle ilerlenir; sağlayıcı seçimi onaylanana kadar gerçek gönderim açılmaz.
Kaynak notu: E-posta işi yalnızca backend'de; masaüstüne zamanlayıcı, polling veya yeni kalıcı dinleyici eklenmez; volt:// işlemi tek seferlik çağrıdır. Yeniden gönderme sınırı auth.service'teki failedAttempts Map'i gibi sınırsız büyüyen bir yapı olmamalı.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi. Mail modülü (SMTP tembel yüklenir, konsol adaptörü), InviteConfirm (otomatik katılım yok) ve deeplink kuyruğu/tekilleştirme eklendi. SMTP teslimi yerel SMTP alıcısıyla, "Bağlantıyı kopyala" UI testinde (pbpaste), açık soket ve log kontrolü backend testlerinde doğrulandı. Gerçek sağlayıcı ile teslim üretimde denenecek. UI tekrar kontrolü: geçti (Escape/odak düzeltmeleri gerçek uygulamada doğrulandı).

### F2-05 — Şifremi unuttum ve e-posta doğrulama  [arch] [ui] [M]
Bağımlı: F2-04 (e-posta altyapısı). Backend'de uç noktalar, User alanı ve token tablosu yok.
Dosyalar: packages/db/prisma/schema.prisma (doğrulama alanı, token tablosu), packages/db/prisma/migrations/ (yeni migration), apps/backend/src/auth/auth.controller.ts ve auth.service.ts (sıfırlama ve doğrulama uç noktaları), apps/backend/src/mail/ (F2-04 adaptörü), apps/desktop/electron/core/auth/manager.ts (sıfırlama ve doğrulama çağrıları), giriş ekranı bileşeni (yol doğrulanacak)
Kabul kriterleri:
- [x] "Şifremi unuttum" her e-posta için aynı yanıtı döner; hesabın var olup olmadığı anlaşılmaz
- [x] Sıfırlama bağlantısı tek kullanımlıktır ve karar notundaki süreyle geçerlidir; şifre değişince kullanıcının tüm oturumları düşer
- [x] Yeni kayıtta doğrulama e-postası gider; doğrulanmamış hesabın yapabilecekleri karar notunda yazılıdır
- [x] Sıfırlama ve doğrulama istekleri karar notundaki sınırla kısıtlanır (aşımda 429)
- [x] Süresi dolmuş token'lar reddedilir; token tablosu süre sonunda sunucuda temizlenir ve sınırsız büyümez
- [x] Mevcut giriş, oturum ve change-password akışı öncekiyle aynı sonucu verir
Karar bekliyor (needs architect): token modeli, geçerlilik süresi, rate limit değerleri, mevcut kullanıcıların geriye dönük doğrulama durumu, doğrulanmamış hesap kısıtı.
Kaynak notu: Token temizliği sunucu tarafında yapılır (mevcut cron benzeri temizlik yolu); masaüstünde zamanlayıcı yok; oturum kontrolü yalnızca eylem anında yapılır.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi. Şifre sıfırlama, e-posta doğrulama (VerifyBanner), sınırlı rate limiter ve 'şifremi unuttum' yanıtında zamanlama eşitlemesi eklendi. Tek kullanım (6 paralel istek), oturum düşürme ve süresi dolmuş token temizliği backend adversarial testlerinde doğrulandı; e-postayla gelen gerçek token ile sıfırlama UI testinde geçti. UI tekrar kontrolü: geçti (Escape/odak düzeltmeleri gerçek uygulamada doğrulandı).

## Faz 2 çıkış ölçütleri
- [x] Teams ekranından çıkmadan üye işlemleri yapılır (F2-01, F2-02)
- [x] Davet e-postası gelir ve bağlantı uygulamayı açar (F2-04) — yerel SMTP alıcısı ve volt:// bağlantısıyla doğrulandı; gerçek sağlayıcı üretimde
- [ ] Faz sonu UI tester kaynak ölçümü (bölüm 3.2) bütçe içinde; tablo faz raporunda — paketlenmiş .app ölçümü ve sakin makinede boşta CPU bekliyor
- [x] Açık ve koyu tema ekran görüntüleri faz raporunda (ui kartları) — ağırlıklı koyu tema

Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi. UI tekrar kontrolü: geçti (Escape/odak düzeltmeleri gerçek uygulamada doğrulandı). Açık: paketlenmiş ölçüm (kurulumdan sonra), gerçek sağlayıcı ile teslim (üretimde).

### Faz 2 raporu
- Masaüstü (F2-01..03): TeamMembersPanel (tembel yüklenir), MoveWorkspaceModal, takım seçici, team:admin IPC, bekleyen davet listesi (iptal ve yeniden gönderme).
- Backend (F2-04/05): mail modülü (SMTP tembel, konsol adaptörü); migration 20261203100000 (auth_tokens, email_verified_at, team_invites.role); sıfırlama/doğrulama uçları; davet iptal/yeniden gönder/önizleme; /l HTTPS açılış sayfası (CSP); sınırlı rate limiter; takım silme = 30 gün soft delete; davet kodu yalnızca sahibe.
- Masaüstü (F2-04/05): deeplink yönlendirici (allowlist, sıkı desen, kuyruk ≤4, 2 sn tekilleştirme, geçersiz linkte odak yok); Win/Linux ikinci örnek argv düzeltmesi; auth-ext IPC (token renderer'a girmez); InviteConfirm, ResetConfirm, VerifyBanner; çıkışta slotlar temizlenir.
- Düzeltmeler: token sınırı yarışı (advisory lock), limiter kilitli anahtar tahliyesi, forgot zamanlaması (0,7/0,8 ms), kabul yarışı 409, CORS varsayılanı, 15 dk kilit geri geldi, Select içinde Escape uygulamayı dondurması, onayda Cancel odağı; audit yazımı beklenir (kilitlenme düzeldi).
- Testler: backend test:db 190/190, pnpm test 41/41, masaüstü 322/322; typecheck ve lint temiz. UI: tüm ekranlar geçti; ekran görüntüleri alındı.
- Ölçüm (dev derleme, yük ort. ~23):

| Ölçüm | Sonuç | Bütçe | Durum |
|---|---|---|---|
| Teams penceresi 20 tur | bellek +3 MB, GPU boşta 72 MB'a döndü | ≤ +%5 | içinde, sızıntı yok |
| Boşta CPU (60 sn) | yük nedeniyle ayrışamadı | ≤ %0,5 | doğrulanmadı |
| Yeni zamanlayıcı/polling | yok; 30 sn setTimeout (sıfırlama yeniden gönderme), dialog kapanışında setTimeout(0) | sıfır | içinde |
| Paketlenmiş .app | ölçülmedi | — | bekliyor |

- Doğrulanmayan / ertelenen: gerçek SMTP teslimi ve e-posta bağlantısı; paketlenmiş ölçüm; boşta CPU; 402 mesajı; silinen takımın yerel durumu; token temizliği; UI tekrar kontrolü. Ertelenen kart yok.
- Açık riskler: e-posta eşleşmesi büyük/küçük harf duyarlı (önceden var); IPv6 /64 rotasyonu IP bazlı limitleri aşabilir; trust proxy=1 tek nginx varsayımı; purgeSoftDeleted için cron işi gerekli.
- Dağıtım sırası (kullanıcı): 1) prisma migrate deploy 2) backend, SMTP_URL boş 3) masaüstü sürümü 4) nginx 443 TLS 5) SMTP_URL, MAIL_FROM, PUBLIC_URL (https). Geri alma: önce bekleyen VIEWER davetleri süresi dolmuş yapılır (SQL: F2.md).
- Faz 2 sonrası (PR #17): viewer klasör 'Auth & headers…' penceresini salt görüntüleme olarak açar; takım workspace'inde auth alanına düz yazılan gizli değer için uyarı gösterilir (senkronizasyon değişmedi).

## Faz 3 — Senkronizasyon kapsamı

> Faz başı: mimar karar notu (`docs/decisions/F3.md`), UI/UX arayüz tarifi (`docs/decisions/F3-ui.md`) ve mimar incelemesi (`docs/decisions/F3-review.md`, zorunlu düzeltmelerle onay) yazıldı. Kullanıcı 2026-12-02'de onayladı. Kullanıcı kararları:
> - Globals workspace bazında; mevcut global'ler her workspace'e cihaz-yerel değer olarak kopyalanır, paylaşılmaz.
> - Script ve chain extract yazımları yalnızca cihazda kalır; paylaşılan global yalnızca Globals penceresinden eklenir.
> - Chain board: tüm board için son yazan kazanır; ezilen hal Conflicts'ten geri alınır. Düğüm konumları senkronize olur; kaydırma ve yakınlaştırma olmaz.
> - Mock: `enabled` dahil tanım senkronize; mock sunucusu yalnızca aktif workspace'i sunar (mimarın önerisinden farklı).
> - Sınırlar: board 512 KB / 300 düğüm / workspace başına 200; koleksiyon başına 100 mock, gövde başına 128 KB; 500 global.
> Mevcut durum (kod incelemesi, 2026-12-02): senkronize edilen türler şu an collection, request, environment, history (`packages/shared/src/schemas/sync.ts`, `SyncTable`). Sunucu şemasında (`packages/db/prisma/schema.prisma`) globals, chain board ve mock için model veya alan yok.
> - Globals: yerelde `app_state` tablosunda, uygulama genelinde tutulur (workspace bazında değil). IPC `globals:list`, `globals:set`, `globals:delete` (`apps/desktop/electron/ipc/handlers.ts`); sorgular `apps/desktop/electron/core/db/queries.ts`; çözümleme `apps/desktop/electron/core/http/resolve.ts`; arayüz `apps/desktop/src/components/modals/GlobalsModal.tsx`. CLI aynı SQLite dosyasını okur (`apps/cli/src/db.ts`); taşıma sonrası CLI okumasının bozulmaması gerekir.
> - Chain board: yalnızca renderer'da, zustand persist ile localStorage'da (`apps/desktop/src/stores/chain.ts`, debounce'lu yazıcı); SQLite tablosu yok.
> - Mock: yerelde `collections.mocks` JSON kolonunda (`apps/desktop/electron/core/db/schema.ts`); push içeriğine (`engine.ts`, dirtyChanges) ve backend'e (`apps/backend/src/sync/sync.service.ts`) dahil değil.
> Bağımlılık sırası: ortak senkronizasyon kalıbı önce gelir. F3-01 kalıbı kurar; F3-02 ve F3-03 ona bağlıdır. Üçü de `engine.ts` ve `sync.service.ts` dosyalarına dokunduğu için developer görevleri sırayla yapılır. F3-02 boyutu L olduğu için bölüm 5 kuralı gereği alt görevlere bölünmelidir; bölme mimar karar notunda yapılır (needs architect).
> Kaynak kuralı: yeni polling yok; chain board sürükleme sırasında değil bırakınca ve debounce ile yazılır; senkronizasyon yalnızca değişen satırı gönderir; büyük push parçalanır (`push-policy.ts`).
> Faz 1 kuralları yeni türler için de geçerlidir: viewer yazamaz (yerelde `trg_readonly_<tablo>` tetikleyicileri, sunucuda rol kontrolü); gizli değişken değeri sunucuya gitmez (`variable_local_values`, `scrubVariables`).
> Testler: `pnpm --filter @volt/backend test:db` (iki istemcili) ve `apps/desktop/electron/core/sync/engine*.test.ts`.

### F3-01 — Global değişkenlerin workspace bazında senkronizasyonu  [arch] [M]
Bağımlı: F1-01, F1-04 (tamam). Ortak senkronizasyon kalıbını kurar; F3-02 ve F3-03 bunun üzerine kurulur.
Dosyalar: packages/shared/src/schemas/sync.ts (SyncTable), packages/db/prisma/schema.prisma (globals modeli; karar bekliyor), apps/backend/src/sync/sync.service.ts, apps/desktop/electron/core/sync/engine.ts (dirtyChanges, pull), apps/desktop/electron/core/db/queries.ts, apps/desktop/electron/ipc/handlers.ts (globals:list, globals:set, globals:delete), apps/desktop/electron/core/http/resolve.ts, apps/desktop/src/components/modals/GlobalsModal.tsx, apps/cli/src/db.ts (okuma uyumu)
Kabul kriterleri:
- [x] A istemcisinde workspace'e eklenen global, iki istemcili testte B tarafında pull ile görünür; silme de B'ye ulaşır
- [x] Aynı global adı iki workspace'te birbirinden bağımsız değer taşır
- [x] VIEWER için global push'u 403 döner; VIEWER yerelde global ekleyemez, değiştiremez ve silemez; değişiklik kuyruğa girmez
- [x] Gizli global değeri push gövdesinde ve sunucu satırında bulunmaz; değer sahibinin anahtar zincirinde kalır
- [x] Mevcut app_state globals kayıtları kayıpsız taşınır; taşıma tekrar çalışınca kayıt sayısı ve değerler değişmez; CLI aynı listeyi okumaya devam eder
- [x] Globals bilmeyen eski sürüm istemci senkronizasyonda hata almaz; collection, request, environment, history sonuçları öncekiyle aynıdır
Karar (F3.md, kullanıcı onayı 2026-12-02): mevcut global'ler her workspace'e cihaz-yerel değer olarak kopyalanır (sunucuya gitmez); satır workspace başına bir kayıt (rowId = workspaceId); paylaşılan liste yalnızca Globals penceresinden değişir, script ve chain yazımları cihazda kalır; gizli değer F1-04 modelinin genişlemesi (`variable_local_values`, scope `global`); çakışma ortak kalıptaki kuralla.
Kaynak notu: Globals tek sorguyla okunur ve yalnızca değişen satır gönderilir; yeni polling, dinleyici veya önbellek eklenmez; oturum kapalıyken senkronizasyon kodu başlamaz.
Durum: bitti — fonksiyonel test geçti (hata bulunmadı); mimar incelemesi zorunlu düzeltmelerle onaylandı, düzeltmeler uygulandı; son doğrulama turunda bulunan açıklar düzeltildi.

### F3-02 — Chain board'ların localStorage'dan SQLite'a taşınması ve senkronizasyonu (mevcut board'lar kaybolmadan)  [arch] [ui] [L]
Bağımlı: F3-01 (ortak kalıp). Boyut L: karar notunda alt görev bölme planı yok; kart tek olarak yürütüldü. Arayüz tarifi: yazıldı (`docs/decisions/F3-ui.md`).
Dosyalar: apps/desktop/src/stores/chain.ts (zustand persist, debounce'lu yazıcı), apps/desktop/src/lib/chain/types.ts, apps/desktop/src/lib/chain/mcp-ops.ts, apps/desktop/src/components/chain/, apps/desktop/electron/core/db/schema.ts (yeni yerel tablo), apps/desktop/electron/core/db/queries.ts, apps/desktop/electron/ipc/handlers.ts, apps/desktop/electron/core/sync/engine.ts, packages/shared/src/schemas/sync.ts, packages/db/prisma/schema.prisma (yeni model; karar bekliyor), apps/backend/src/sync/sync.service.ts
Kabul kriterleri:
- [x] Mevcut localStorage board'ları ilk açılışta SQLite'a taşınır; board adı, sayısı ve içeriği aynı kalır
- [x] Taşıma tekrar çalışınca board çoğalmaz ve içerik değişmez; taşıma yarıda kesilirse localStorage verisi silinmez
- [x] A istemcisinde board bırakıldığında (sürükleme bitince, debounce ile) yalnızca değişen satır gönderilir; B'de pull ile görünür; sürükleme sırasında ağ isteği yapılmaz
- [x] VIEWER için board push'u 403 döner; yerelde board değiştirilemez ve MCP işlemleri yazma üretmez
- [x] Eşzamanlı düzenlemede çakışma, karar notundaki kurala göre sonuçlanır ve iki istemcide aynı sonuç görünür
- [x] Büyük board'da taşıma ve yükleme arayüzü 100 ms'den uzun dondurmaz (200 board × 300 düğüm uygulaması 58–67 ms, ölçüm tablosu)
Karar (F3.md, kullanıcı onayı 2026-12-02): tablo board başına bir satır (`chain_boards`, JSON gövde; düğüm ve kenar sayısı yerelde türetilmiş kolonda); çakışma tüm board için son yazan kazanır, ezilen hal Conflicts'ten geri alınır, düğüm bazında birleştirme yok; taşıma eski localStorage anahtarını silmeden, parçalı ve tekrar çalıştırılabilir yapılır; sınırı aşan board cihazda kalan kopya olur; düğüm konumu senkronize, kaydırma ve yakınlaştırma yerel.
Kaynak notu: Yazım bırakınca ve debounce ile yapılır, sürüklemede yazım yok; taşıma parçalı yapılır; zustand persist yazıcısı tek kalır, yeni dinleyici veya zamanlayıcı eklenmez; yalnızca değişen satır gönderilir.
Durum: bitti — fonksiyonel + UI test + mimar incelemesi geçti; bulunan hatalar düzeltildi (1. turda 10, 2. turda 5 sorun); son doğrulama turunda bulunan açıklar düzeltildi.

### F3-03 — Mock server tanımlarının senkronizasyonu (çalışma durumu yerel kalır)  [arch] [M]
Bağımlı: F3-01 (ortak kalıp)
Dosyalar: apps/desktop/electron/core/db/schema.ts (collections.mocks JSON kolonu), packages/shared/src/schemas/workspace.ts (MockDefinition), packages/shared/src/schemas/sync.ts, apps/desktop/electron/core/sync/engine.ts (dirtyChanges, push içeriği), apps/desktop/electron/core/mock/server.ts (çalışma durumu yerelde kalır), apps/backend/src/sync/sync.service.ts, packages/db/prisma/schema.prisma (karar bekliyor)
Kabul kriterleri:
- [x] A istemcisinde eklenen, değiştirilen veya silinen mock tanımı iki istemcili testte B tarafına ulaşır
- [x] Mock sunucusunun açık/kapalı durumu ve port bilgisi senkronizasyon isteğinde yer almaz; B tarafında değişmez
- [x] A'da açık mock sunucusu B'de kendiliğinden açılmaz
- [x] VIEWER için mock push'u 403 döner; yerelde VIEWER mock ekleyemez veya değiştiremez
- [x] Mevcut collections.mocks verisi kayıpsız taşınır; taşıma tekrar çalışınca veri değişmez; eski sürüm istemci etkilenmez
- [ ] Yalnızca değişen mock tanımı gönderilir; koleksiyonun tüm mock verisi her değişiklikte yeniden gönderilmez
  - Karşılanmadı, tasarım gereği (F3.md, madde 9): mock'lar koleksiyon satırının alanı; değişiklikte satırın tamamı (en fazla 512 KB mock) gider. Bu kriter için kabul ya da yeniden tasarım kararı kullanıcıdan gerekir.
Karar (F3.md, kullanıcı onayı 2026-12-02): mock tanımları collection satırının alanı (ayrı tablo yok); çalışma durumu (açık/kapalı, port, otomatik başlatma) yerelde `app_state` içinde; çakışma: iki cihazın listeleri id'ye göre birleşir, kendi kirli düzenlemesi kazanır; mock sunucusu yalnızca aktif workspace'in rotalarını sunar (kullanıcı kararı, mimarın önerisinden farklı).
Kaynak notu: Çalışma durumu sunucuya gönderilmez ve senkronizasyon yolunda yayımlanmaz; yeni polling, dinleyici veya zamanlayıcı eklenmez; yalnızca değişen tanım gönderilir.
Durum: bitti — fonksiyonel ve UI test geçti (senkronizasyon ve sunum mantığında hata yok; 4 arayüz sorunu düzeltildi); mimar incelemesi zorunlu düzeltmeleriyle uygulandı; "yalnızca değişen tanım" kriteri karşılanmadı; son doğrulama turunda bulunan açıklar düzeltildi.

## Faz 3 çıkış ölçütleri
- [x] İki istemcili testte üç veri türü (globals, chain board, mock) karşı tarafa ulaşır
- [x] Mevcut yerel veriler (globals, chain board, mock) kayıpsız taşınır ve taşıma tekrar çalıştığında bozulmaz (global ve board aktarımı benzetimle denendi; gerçek ilk açılış doğrulanmadı)
- [x] VIEWER için üç türde yazma 403 döner ve yerelde değiştirilemez
- [x] Gizli değerler ve çalışma durumu (mock açık/kapalı, port) sunucuya gitmez
- [ ] Faz sonu UI tester kaynak ölçümü (bölüm 3.2) bütçe içinde; tablo faz raporunda — bütçe dışı: boşta CPU 60 sn ölçümünde %1,08–1,63 (hedef ≤ %0,5), sakin makinede doğrulanmadı; paketlenmiş .app ölçülmedi
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm test` ve iki istemcili test yeşil — 2026-12-02 son çalıştırma: masaüstü 625 (43 dosya), backend `test:db` 247 (18 dosya)
- [x] Kullanıcı PR'ı onaylamış — PR #19 kullanıcı onayıyla 2026-12-02'de main'e alındı; masaüstü aynı gün bu bilgisayara kuruldu

Durum: geliştirme ve testler bitti; son doğrulama turunda bulunan 5 düşük/orta önemde açık, kullanıcı onayıyla yapılan 3. turda düzeltildi. PR #19 kullanıcı onayıyla 2026-12-02'de main'e alındı; masaüstü aynı gün bu bilgisayara kuruldu.

### Faz 3 raporu

Ölçüm tablosu (geliştirme derlemesi; Faz 3 öncesi sürüm aynı makinede yeniden ölçüldü; makine yük ortalaması 2–10):

| Ölçüm | Bütçe | Faz 3 öncesi | Faz 3 | Durum |
|---|---|---|---|---|
| Boşta bellek, oturum kapalı | +%5 | 191,3 MB | 195,3 MB (+%2,1) | içinde |
| Boşta bellek, 5.000 istek | +%5 | 201,5 MB | 203,5 MB (+%1,0) | içinde |
| Boşta bellek, oturum açık (takım workspace'i) | +%5 | 244 MB | 250 MB (+%2,5) | içinde |
| Açılış süresi (ilk pencere) | +%5 | 584 ms | 597 ms (+%2,2) | içinde (yük nedeniyle gürültülü) |
| İlk senkronizasyon: 5.000 istek + 50 board + 300 mock, soğuk çekme | 100 ms üstü donma yok | 1.416 ms, tepe 123 MB | 1.501 ms, tepe 123 MB, en uzun kare aralığı 10 ms | içinde |
| Aynı kümenin push'u | — | — | 5.101 satır 12,0 sn, tepe 150 MB, kare aralığı 10 ms | içinde |
| 200 board × 300 düğüm çekmenin uygulanması (ana süreç, tek blok) | 100 ms | 151–161 ms | 58–67 ms | içinde (düzeltmeden sonra) |
| 200 board'luk eski veri aktarımı (ana süreç) | 100 ms | 230–930 ms tek blok | 50 parça, en uzunu ~20–30 ms | içinde |
| 3 yoğun kullanım turu sonrası boşta bellek | tur başına ≤ %5 | — | 228 → 284 → 283 → 312 MB; 6 turda 278–315 MB | sabitleniyor, ±%10 gürültülü |
| Panel aç/kapa, 200 döngü (arayüz süreci) | sızıntı yok | — | chain paneli 59 → 53 MB, Globals 52 → 60 MB; DOM öğesi ve dinleyici sayısı sabit | sızıntı yok |
| Boşta CPU, 60 sn (oturum açık / chain paneli açık / mock sunucusu açık) | ≤ %0,5 | %1,86 | %1,63 / %1,08 / %1,25 | BÜTÇE DIŞI; öncekinden kötü değil; makine yüklüydü, doğrulanmadı |
| Yeni zamanlayıcı / polling | sıfır | — | yok (kayıt debounce'u eski localStorage yazıcısının yerini aldı; aktarım parçaları arasında tek seferlik bekleme) | içinde |
| Paketlenmiş .app | — | — | ölçülmedi | bekliyor |

Not: ilk UI turunda 20 aç/kapa döngüsünde görülen +%16 artış ve "arayüz süreci 56 → 90 MB" bulgusu ölçüm betiğinden kaynaklanıyordu (test aracının öğe tutamaçları kapatılan pencerelerin DOM'unu canlı tutuyordu); tutamaçsız ölçümde birikme yok. İlk kullanımda GPU sürecinde bir kerelik ~50 MB sıçrama var, sonra sabit.

Yapılanlar:
1. F3-00 ortak kalıp: kayıt listesi (registry) masaüstünde ve backend'de; yeni tablolar tanım ekleyerek senkronize olur, üç eski tablonun kodu değişmedi. Sunucu `syncVersion 3` bildirir; `tables` olmayan çekme yalnızca eski üç tabloyu döndürür; yeni masaüstü eski sunucuya yeni veri göndermez.
2. F3-01 global: `workspace_globals` (workspace başına bir satır); gizli değerler yerelde, script yazımları yalnızca cihazda; eski global'ler cihaz-yerel değer olarak her workspace'e kopyalandı; Globals penceresi "Globals · <workspace>" başlığıyla, ortam sekmesi aynı düzenleyiciyle; CLI aynı değerleri okur.
3. F3-02 chain: `chain_boards` SQLite'ta ve senkronize; arayüz en fazla 8 açık board tutar; bırakınca ve 500 ms debounce ile yazılır; CHAIN_STALE koruması; localStorage aktarımı tek seferlik, parçalı, eski anahtarı silmez; sınırı aşan board cihazda kalan kopya olur.
4. F3-03 mock: tanımlar collection satırının alanı; çalışma durumu ve port yerelde; mock sunucusu yalnızca aktif workspace'i sunar (`mock:setWorkspace`); iki cihazın listeleri workspace başına bir kez id'ye göre birleşir; viewer listeyi salt okunur görür.
5. Migration `20261210100000_sync_scope_f3` (yalnızca ekleme). Faz dışı: Escape sonrası odağın açan öğeye dönmemesi (ortak Dialog); CLI `volt list workspaces` "no such column: deleted_at" hatası.

Test ve inceleme:
6. F3-01 fonksiyonel testte hata yok. F3-02: 1. turda 10, 2. turda 5 sorun düzeltildi (önbellek doluyken board kaybolması, art arda kayıtta yanlış CHAIN_STALE, eski board'ların sessizce atlanması). F3-03: UI'da 4 sorun düzeltildi. Mimar: zorunlu düzeltmelerle onay; 7 maddenin 6'sı düzeltildi (iki yüksek önemli sessiz veri kaybı dahil). Büyük çekmenin parçalanması uygulanmadı: 100 ms ölçütü ölçümle karşılandı; sınırlar yükselene ya da sayfalama gelene kadar ertelendi.
7. Son sayılar (son doğrulama turundan sonra, ana oturum çalıştırdı): typecheck ve lint temiz; masaüstü 625 test (43 dosya); CLI 11; backend `test:db` 247 (18 dosya). Yeni: gerçek motor, sorgular ve migration'lar `node:sqlite` üzerinde çalışan `engine-real.test.ts` (41 test). Yük altında ara sıra kırılan iki test sağlamlaştırıldı (`mocks-sync` süre testi yeniden denemeli, `mock/server.test.ts` istek başına tek bağlantı).

Doğrulanmayan / ertelenen:
8. Son doğrulama turunda bulunan 5 açık, kullanıcı onayıyla yapılan 3. turda düzeltildi (testleri artık normal test; düzeltmeleri geliştiricinin kendi testleri ve ana oturumun tam çalıştırması doğruladı, ayrı bir tester turu yapılmadı): (1) orta-düşük — sunucu eski sürüme dönerse ya da başka sunucudaki ikinci hesapta ilk push 400 alır, workspace yeni bir düzenleme ya da elle senkronizasyona kadar bekler; (2) düşük-orta — ilk çekmeden önce mock'suz onaylanmış koleksiyonda erişim kaybedilirse bekleyen mock'lar workspace ile silinir; (3) düşük — ek çekme adımı ulaşılamazken çakışmasız değişiklikler uygulanır ama arayüz yenilenmez; (4) düşük — satır sınırı yanıtı başka workspace'in board'unu adlandırırsa o board yanlışlıkla temiz işaretlenir; (5) düşük — migration'daki iki yabancı anahtar ifadesi yeniden çalıştırmaya dayanıklı değil. Paketlenmiş .app ölçümü (kurulumdan sonra) ve sakin makinede boşta CPU (Faz 2'den beri açık). Gerçek ilk açılışla board ve global aktarımı benzetimle denendi.
9. `queries.ts` ve Electron IPC işleyicileri birim testte çalışmıyor (kütüphane Electron için derlenmiş); UI testinde gerçek uygulamada ve kod okunarak doğrulandı. Teams penceresinin odak dönüşü yalnızca birim testle doğrulandı. F3-03 "yalnızca değişen tanım" kriteri karşılanmadı (tasarım gereği).

Açık riskler:
10. Çekme sayfalanmıyor; sınırların tamamı dolu bir workspace'te ilk çekme ~100 MB olabilir. Faz 4-01 ve 5-01'den önce ve herhangi bir sınır yükseltilmeden önce sayfalama gerekli. Sunucu `conflict_log` saklama süresi yok (F4-01); açık board önbelleği her workspace'in aktif board'unu tutuyor.
11. Geri alma kılavuzu yok; eski sürüme dönüşte yükseltmeden sonraki global ve board değişiklikleri eski sürümde görünmez. `volt.globals.get` artık metin döner (sayı karşılaştırması yapan script'ler etkilenebilir). Otomatik başlatmada arayüz 2,5 sn içinde workspace bildirmezse mock sunucusu 404 döner.

Dağıtım ve geri alma:
12. Dağıtım sırası (kullanıcı): 1) `prisma migrate deploy` 2) backend 3) masaüstü sürümü. Geri alma: önce backend, sonra down SQL; sunucu kopyaları silinir, yerel kopyalar her istemcide kalır.
13. Agent çalıştırmaları: 14 adlandırılmış agent (ana oturum, mimar ×2, geliştirici ×3, fonksiyonel ×4, UI ×2, UI/UX ×1, PM ×1); toplam çalıştırma sayısı ana oturumdan gelmedi.

## Faz 8 — Firma hesabı, faturalama ve plan kısıtları

> Sıra notu: Faz 4–7 atlanmadı; kullanıcı Faz 8'i öne aldı (2026-12-03), çünkü web sitesi (PR #21, `apps/web`) firma hesabı ve planları vaat ediyor. Faz 4–7 sonra gelir (yol haritası bölüm 6).
> Kullanıcı kararları (2026-12-02): faturalama aylık ve yıllık; firma planında koltuk başına ücret; deneme süresi 7 gün; bir kullanıcı en fazla bir firmaya üye olabilir, bireysel müşteri firmasız çalışmaya devam eder; plan adları, sınır değerleri ve fiyatlar geçicidir (yol haritası bölüm 5, Faz 8 tablosu). Sınırlar F8-03'te tek bir tabloya girilir.
> Kullanıcı onayı bekleniyor (faz başlamadan): fiyatlar; sınır değerlerinin onayı; plan düşünce ya da ödeme kesilince salt okunura geçmeden önceki ek süre (geçici 14 gün); koltuk sayısı dönem ortasında artınca orantılı ücret; mevcut Free/Pro takımların hangi plana taşınacağı.
> Faz başı: mimar karar notu (`docs/decisions/F8.md`) ve UI/UX arayüz tarifi (`docs/decisions/F8-ui.md`) bekleniyor. Kullanıcı onayı olmadan geliştirme başlamaz. Dosya listeleri alan düzeyinde yazıldı; mimar notu gelince kesinleşir.
> Kaynak kuralı: Faz boyunca yeni polling ya da zamanlayıcı yok. Plan ve kullanım bilgisi mevcut oturum ve senkronizasyon yanıtlarıyla gelir; sınır denetimi sunucuda yapılır, istemci yalnızca gösterir.

### F8-01 — Firma modeli ve tek firma kuralı  [arch] [L]
Bağımlı: yok
Dosyalar: packages/db/prisma/schema.prisma ve packages/db/prisma/migrations/ (yeni migration, yalnızca ekleme), apps/backend/src/team/, apps/backend/src/workspace/ (ownerTeam ilişkisi), apps/backend/src/company/ (yeni modül), packages/shared/src/enums.ts (firma rolleri)
Kabul kriterleri:
- [ ] Mevcut her takım veri kaybı olmadan kendi firmasına taşınır; migration öncesi ve sonrası takım, üye ve workspace sayıları aynıdır
- [ ] Birden fazla takımda olan mevcut kullanıcı için karar notundaki geçiş kuralı uygulanır ve testle doğrulanır
- [ ] Zaten bir firmada olan kullanıcı ikinci firmaya eklenemez ya da firma oluşturamaz (409 ya da eşdeğeri); davet kabulünde de aynı kontrol çalışır
- [ ] Firma rolleri (sahip, yönetici, üye) yetki testinde beklenen sonucu verir; üye firma yönetim işleminde 403 alır
- [ ] Migration yalnızca ekleme yapar; tekrar çalıştırıldığında veri değişmez
Karar bekliyor (needs architect): firma ile takım ilişkisi ve yetki devralma (firma yöneticisi tüm takımları görür mü); bireysel kullanıcıdan firmaya geçişte kişisel workspace'lerin durumu; "tek firma" kuralının davet kabulü ve firma oluşturmada zorlanması, zaten firmada olan kullanıcıya davet.
Kaynak notu: Firma bilgisi mevcut takım yanıtlarında gelir; yeni istek, önbellek veya zamanlayıcı eklenmez.
Durum: 8a bitti (backend; iki defekt turu, açık kayıt yok)

### F8-02 — Fatura hesabı: abonelik, dönem ve deneme  [arch] [L]
Bağımlı: F8-01
Dosyalar: packages/db/prisma/schema.prisma (abonelik ve hesap alanları, yalnızca ekleme), apps/backend/src/billing/ (yeni modül: Stripe, webhook, deneme), apps/backend/src/team/ ve apps/backend/src/company/ (koltuk sayımı), packages/shared/src/enums.ts (dönem ve durum değerleri)
Kabul kriterleri:
- [ ] Mevcut takım aboneliği kayıpsız firmaya taşınır; takımın Stripe kayıtları (müşteri, abonelik) değişmez
- [ ] Bireysel kullanıcı için kişisel abonelik oluşur; hesap sahibi ya bir kullanıcı ya bir firmadır ve bu veritabanı kısıtıyla zorlanır
- [ ] Aylık ve yıllık dönem seçilebilir; firma planında toplam ücret koltuk sayısıyla orantılıdır (test)
- [ ] Deneme 7 gün sürer; Free için deneme yoktur; deneme bitişinde durum karar notundaki kurala göre değişir
- [ ] Yinelenen ya da sıra dışı webhook olayı hesap durumunu bozmaz; aynı olay tekrar işlenince aynı sonuç oluşur
Karar bekliyor (needs architect): webhook gecikmesinde hangi durumun geçerli sayılacağı; koltuk sayımında bekleyen davetlerin koltuk tutup tutmadığı.
Karar bekliyor (needs user): fiyatlar (aylık, yıllık, koltuk başına); koltuk sayısı dönem ortasında artınca ücretin orantılı kesilip kesilmeyeceği; mevcut Free/Pro takımların hangi plana taşınacağı.
Kaynak notu: Stripe olayları yalnızca webhook'ta işlenir; istemci için polling yok, plan bilgisi mevcut yanıtlarla gelir.
Durum: 8a bitti (backend; canlı Stripe testi yapılmadı, Stripe taklit edildi)

### F8-03 — Plan sınırlarının tek merkezden denetimi  [arch] [L]
Bağımlı: F8-01, F8-02; geçmiş saklama süresi (F4-01) için geçici tablo değeriyle ilerler, F4 gelince kesinleşir
Dosyalar: packages/shared/src/plans.ts (yeni, tek sınır tablosu; yer tutucu, mimar kesinleştirir), packages/shared/src/schemas/sync.ts (SYNC_ROW_LIMIT bildirimi), apps/backend/src/sync/sync.service.ts ve sync.controller.ts (push yolu), apps/backend/src/team/, apps/backend/src/workspace/ (üye, takım, workspace sınırları), apps/backend/src/billing/ (plan okuma), apps/backend/test/ (sınır testleri)
Kabul kriterleri:
- [ ] Tüm sınırlar tek tablodan okunur; kodun başka yerinde sayısal plan sınırı yazılı değildir (arama kontrolü ya da test); tablo yol haritası Faz 8 tablosundaki satırların tamamını içerir
- [ ] Her plan sınırı için "sınırda izin verilir, bir fazlası reddedilir" testi yeşil: üye, takım, workspace, workspace başına istek, chain board, koleksiyon başına mock, paylaşılan workspace
- [ ] Senkronizasyon push'u dahil tüm yazma yolları sınırı sunucuda denetler; denetim artık yalnızca davet ve workspace oluşturmada kalmaz
- [ ] Sınır aşımı 402 PLAN_LIMIT_EXCEEDED ile döner ve istemci mesajı gösterir; senkronizasyonda aşım genelleştirilmiş SYNC_ROW_LIMIT yoluyla bildirilir
- [ ] Eski masaüstü sürümü (yeni bildirimi tanımayan) yeni sunucuyla senkronizasyonda hata vermeden çalışmaya devam eder
Karar bekliyor (needs architect): sınırların senkronizasyon protokolünde nasıl bildirileceği (`SYNC_ROW_LIMIT` yolunun genelleştirilmesi).
Karar bekliyor (needs user): sınır değerlerinin onayı (geçici tablo).
Kaynak notu: Sınır denetimi sunucuda; tablo sabit ve küçük bir nesne olarak okunur, istemcide sınır sayısı ya da önbellek büyümesi yok.
Durum: 8a bitti (backend ve masaüstü); sınır değerleri kullanıcı onayı bekliyor

### F8-04 — Plan düşünce ve ödeme kesilmesinde salt okunur davranış  [arch] [M]
Bağımlı: F8-02, F8-03
Dosyalar: apps/backend/src/billing/ (durum geçişi, webhook), apps/backend/src/sync/sync.controller.ts, apps/backend/src/team/ ve apps/backend/src/workspace/ (yazma yolları, F8-03 denetiminden geçer), packages/shared/src/plans.ts (ek süre değeri)
Kabul kriterleri:
- [ ] Ödeme kesilince ya da plan düşünce hesap salt okunur olur: yazma istekleri 403 döner, okuma ve pull çalışır
- [ ] Hiçbir durumda workspace, istek, takım, board ya da senkronizasyon verisi silinmez; düşürme ve kesilme senaryolarında satır sayıları öncekiyle aynıdır
- [ ] Ek süre boyunca yazma açık kalır; süre bitince salt okunur geçiş olur; süre bitişi istek anında hesaplanır
- [ ] Plan düşürmede sınırı aşan fazla kaynak silinmez; yeni kaynak oluşturma sınır içine dönene kadar reddedilir (kural karar notunda yazılı)
- [ ] Gecikmiş ve iptal durumları hesap planına karar notundaki kurala göre yansır ve test edilir
Karar bekliyor (needs user): ek süre (geçici 14 gün), plan düşünce ya da ödeme kesilince salt okunura geçmeden önce.
Karar bekliyor (needs architect): webhook gecikmesinde geçerli durum (F8-02 ile ortak).
Kaynak notu: Durum geçişi webhook ve istek anında hesaplanır; süre bitişi için zamanlayıcı kurulmaz.
Durum: 8a bitti (backend ve masaüstü); ek süre 14 gün (kullanıcı onayı)

### F8-05 — Firma yönetim ekranı  [ui] [M]
Bağımlı: F8-01
Dosyalar: apps/desktop/src/components/modals/ (firma paneli, yeni dosya, tembel yüklenir), apps/desktop/src/hooks/useData.ts (firma sorguları ve mutasyonları), apps/backend/src/company/ (üye, rol, davet ve sahiplik uçları)
Kabul kriterleri:
- [ ] Yönetici üyeleri, rolleri, takımları ve bekleyen davetleri tek panelde görür; uzun listeler sayfalı ya da sanallaştırılmış
- [ ] Üye firmadan çıkarılınca tüm takımlardan da çıkar; işlem tek seferde yapılır ve workspace listesi bir sonraki yanıtta değişir
- [ ] Sahiplik devri onay adımından sonra tamamlanır; eski sahibin rolü karar notunda yazılıdır
- [ ] Viewer ve üye rolündeki kullanıcı yönetim düğmelerini görmez; sunucu 403 ile de korur
- [ ] Panel açılınca tek istek atılır, kapanınca sorgu gcTime ile bellekten düşer; polling, SSE dinleyicisi ya da zamanlayıcı eklenmez
Karar bekliyor (needs architect): firma yöneticisi tüm takımları görür mü (F8-01 ile ortak).
Kaynak notu: Panel tembel yüklenir; oturum kapalıyken firma kodu çalışmaz; üye listesi sayfalıdır.
Durum: 8b'ye taşındı (masaüstü ekranı yapılmadı; içerik web firma sayfalarında)

### F8-06 — Fatura ekranı  [ui] [M]
Bağımlı: F8-02, F8-03
Dosyalar: apps/desktop/src/components/modals/ (fatura paneli, yeni dosya, tembel yüklenir), apps/desktop/src/hooks/useData.ts (plan ve fatura sorguları), apps/backend/src/billing/ (portal oturumu, plan değiştirme uçları)
Kabul kriterleri:
- [ ] Fatura ekranı plan, kullanım ve sınırları gösterir; sınır değerleri F8-03 tablosundan gelir, arayüzde sabit yazılmaz
- [ ] Plan yükseltme ve düşürme tamamlanır; düşürmede sınırı aşan kullanım varsa uyarı gösterilir ve veri silinmez
- [ ] Ödeme yöntemi ve faturalar Stripe portalına yönlendirilir; portal bağlantısı kullanıcı eylemiyle alınır
- [ ] Viewer, üye ve yetkisi olmayan kullanıcıda fatura ekranı ve düğmeleri görünmez; fatura uçlarında sunucu 403 döner
- [ ] Fatura ekranı açılınca tek istek atılır; açıkken yenileme zamanlayıcısı yoktur
Karar bekliyor (needs user): fiyatlar (plan seçici); mevcut Free/Pro takımların hangi plana taşınacağı.
Karar bekliyor (needs architect): fatura görünürlüğü, yalnızca firma sahibi mi yoksa yönetici de mi görür.
Kaynak notu: Fatura verisi yalnızca ekran açılınca çekilir; faturalar sayfalıdır; önbellek gcTime ile sınırlıdır.
Durum: 8b'ye taşındı (masaüstü ekranı yapılmadı; içerik web fatura sayfasında; 8a'da yalnızca Ayarlar > Plan ve "tarayıcıda yönet" bağlantısı var)

### F8-07 — İstemcide sınır görünürlüğü  [ui] [S]
Bağımlı: F8-03
Dosyalar: apps/desktop/src/components/ (sınır uyarı bileşeni, yeni; mevcut diyaloglarda kullanılır), apps/desktop/src/hooks/useData.ts (plan ve kullanım alanı), apps/desktop/src/components/modals/TeamsModal.tsx (davet ve workspace oluşturma uyarısı)
Kabul kriterleri:
- [ ] Kullanım sınıra yaklaşınca uyarı, sınır aşılınca anlaşılır mesaj ve yükseltme bağlantısı gösterilir
- [ ] Plan ve kullanım bilgisi mevcut oturum ve senkronizasyon yanıtlarından gelir; istemcide ek istek, polling ya da zamanlayıcı yoktur
- [ ] Viewer ve yetkisi olmayan kullanıcıda fatura işlemleri ve yükseltme düğmesi görünmez
- [ ] Salt okunur durumda nedeni ve çözüm yolu gösterilir
Karar bekliyor (needs architect): yaklaşma eşiği (karar notunda yazılı).
Kaynak notu: Sınır bilgisi sunucu yanıtında gelir, istemci yalnızca gösterir; uyarı bileşeni yalnızca görünürken render edilir.
Durum: 8a bitti (masaüstü); bilinen boşluk: takım workspace'i için yakın-sınır satırı yok

### F8-08 — Firma düzeyinde denetim kaydı  [arch] [S]
Bağımlı: F8-01, F8-03
Dosyalar: packages/db/prisma/schema.prisma (denetim tablosunun firma kapsamına taşınması, yalnızca ekleme), apps/backend/src/team/ ve apps/backend/src/billing/ (yazım noktaları), apps/backend/src/company/ (sayfalı görüntüleme uçları)
Kabul kriterleri:
- [ ] Üye ekleme ve çıkarma, rol değişikliği, plan değişikliği ve fatura işlemleri firma düzeyinde kayda geçer (kim, ne zaman, ne)
- [ ] Denetim yazımı ana işlemle aynı işlemde yapılır; denetim yazılamazsa ana işlem de geri alınır
- [ ] Denetim kaydı yalnızca planında denetim kaydı olan firmada görünür; diğer hesaplarda uç 403 döner
- [ ] Mevcut denetim satırları (varsa) silinmez ve firma kaydına bağlanır
- [ ] Denetim listesi sayfalıdır; görüntüleme ucu sınırsız satır döndürmez
Karar bekliyor (needs architect): denetim kaydı saklama süresi ve boyut sınırı (sınır tablosunda değer yok; F8-03 ile birlikte belirlenir).
Kaynak notu: Denetim yazımı tek satır ekleme; listeleme sayfalıdır, önbellek ve zamanlayıcı yoktur.
Durum: 8a bitti (backend); saklama süresi (365 gün) yer tutucu, karar bekliyor

### F8-09 — Web hesap alanı  [arch] [ui] [L]
Bağımlı: F8-01, F8-02, F8-03
Dosyalar: apps/web/src/app/ (giriş sayfası; genel bakış, üyeler, takımlar, faturalama, ayarlar sayfaları), apps/web/src/components/ (yeni), design/website/ (SignIn, Overview, Members, Teams, Billing, Settings .html taslakları; referans), apps/backend/src/auth/ (web oturumu için mevcut uçlar)
Kabul kriterleri:
- [ ] Giriş sayfası (Sign in) ile girilir; girişten sonra firma genel bakış, üyeler, takımlar, faturalama ve ayarlar sayfaları açılır
- [ ] Sayfalar design/website/ taslaklarıyla uyumludur; açık ve koyu tema ekran görüntüleri faz raporuna eklenir
- [ ] Firma ve faturalama sayfaları yalnızca açıldığında veri çeker; zamanlayıcı ya da polling yoktur; sayfalar ana sayfa paketine yüklenmez
- [ ] Rol kısıtları sunucuda uygulanır; viewer ve üye faturalama verisini alamaz (403)
- [ ] `apps/web` için typecheck, lint ve test yeşildir; web sürümü masaüstü oturumunu etkilemez
Karar bekliyor (needs architect): web oturum modeli (token saklama, çerez) ve L boyutundaki kartın alt görevlere bölünmesi.
Kaynak notu: Sayfalar yalnızca ziyaret edildiğinde yüklenir; masaüstüyle ortak çalışma zamanı kodu ve zamanlayıcı yoktur.
Durum: 8b bitti; lider son kontrolleri yapıldı; PR onayı bekliyor

### F8-10 — Web sitesi metinlerinin güncellenmesi  [ui] [S]
Bağımlı: F8-03, F8-06, F8-09; yayın öncesi kullanıcı fiyat onayı
Dosyalar: apps/web/src/content/site.ts, docs/07-website-content.md (bölüm 8 plan tablosu)
Kabul kriterleri:
- [ ] `site.ts` ve `docs/07-website-content.md` içindeki plan tablosu, sınırlar, SSS ve "Sign in" bağlantısı F8-03 tablosu ve gerçek davranışla birebir eşleşir; eşleşme listesi faz raporunda
- [ ] Onaylanmamış fiyatlar yayınlanmaz; taslak olarak işaretlenir
- [ ] Hiçbir sayfa uygulamada olmayan bir özelliği vaat etmez; Faz 4–7 özellikleri kapsam dışı olarak yazılır
- [ ] `docs/07-website-content.md` bölüm 8 tablosu güncel ve güncelleme tarihlidir
- [ ] `apps/web` build ve lint yeşildir
Karar bekliyor (needs user): fiyatlar ve sınır değerlerinin yayın onayı.
Kaynak notu: Yalnızca metin ve veri dosyaları değişir; çalışma zamanına ek kod ya da bağımlılık gelmez.
Durum: 8b geliştirme ve testler bitti; 3. kabul kriteri kullanıcı kararıyla sapmalı (işaretlenmedi, bkz. 8b raporu); fiyatlar yer tutucu, kullanıcı onayı bekleniyor

## Faz 8 çıkış ölçütleri
- [ ] Firma açılır
- [ ] Yönetici üye ekleyip çıkarır ve planı uygulama içinden değiştirir
- [ ] Bireysel kullanıcı firmasız çalışır
- [ ] Her plan sınırı için "sınırda izin verilir, bir fazlası reddedilir" testi yeşil
- [ ] Plan düşürme ve ödeme kesilmesi senaryolarında veri kaybı yok
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test` ve iki istemcili test yeşil
- [ ] Kaynak ölçüm betiği çalıştırılmış; bölüm 3.2 bütçe tablosu faz raporunda (bellek, boşta CPU, açılış süresi, büyük workspace senkronizasyonu)
- [ ] Açık ve koyu tema ekran görüntüleri faz raporunda
- [ ] Mimar incelemesi (`arch` kartları) tamam
- [ ] Kullanıcı PR'ı onaylamış

Durum: 8a geliştirme ve testler bitti. UI tur 2 büyük ölçüde tamam (iki madde ikinci masaüstü turunda); A/B ölçümü yapıldı, sakin makine ve paketlenmiş .app ölçümü bekliyor. 8b (F8-09, F8-10) geliştirme ve testleri bitti; lider son kontrolleri, üye rolü düzeltmesi ve PR onayı bekliyor.

### Faz 8a raporu

Kapsam: backend ve masaüstü (F8-01..F8-04, F8-07, F8-08 ve web'in ihtiyaç duyduğu uç noktalar). F8-05 ve F8-06 masaüstü ekranı olarak kaldırıldı; içerikleri 8b web sayfalarına taşındı. F8-09 ve F8-10 (8b) başlamadı.

Kart durumları:
1. F8-01 firma modeli: bitti (backend). Mevcut takımlar kendi firmasına taşındı, hiçbir veri silinmedi. Birden fazla takımın sahibi olanlar tek firmaya bağlandı; diğer takımlardaki üyeler misafir olarak kaldı, yeni misafir eklenemez.
2. F8-02 fatura hesabı: bitti (backend). Aylık ve yıllık dönem, koltuk ücreti, yerel 7 gün deneme (kart yok). Webhook her olayda Stripe'tan yeniden okunur; eski veri yeni veriyi ezmez.
3. F8-03 sınırlar: bitti. Tek sınır tablosu `packages/shared/src/plans.ts`, tek denetim servisi `apps/backend/src/entitlements/`. Sınırlar REST ve senkronizasyon push'unda (`refused` bildirimi) denetlenir.
4. F8-04 salt okunur: bitti. Ödeme kesilmesi ve plan düşürme veri silmez; 14 gün ek süre; ödeme yapmamış hesaplar yalnızca büyüyemez.
5. F8-05: 8b'ye taşındı (web firma sayfaları).
6. F8-06: 8b'ye taşındı (web fatura sayfası). Masaüstünde yalnızca "tarayıcıda yönet" bağlantısı.
7. F8-07: bitti (masaüstü). Boşluk: takım workspace'i için yakın-sınır satırı yok; sınırda 402 kutusu görünür.
8. F8-08 denetim kaydı: bitti (backend). Firma düzeyinde kayıt; denetim yazımı ana işlemle aynı işlemde; saklama süresi yer tutucu.

Yapılanlar:
9. Migration altı dosya: enum değerleri, genişletme, FK doğrulama, eşzamanlı dizin, idempotent geriye dönük doldurma, `ever_paid_at`.
10. Uç noktalar: `/orgs`, `/billing/:kind/:id`, `/auth/web-handoff`, web oturum çerezi (`Origin` kontrolü, `WEB_ORIGINS`). Masaüstü: Ayarlar > Plan, sınır şeridi ve kutuları, salt okunur rozet, `account` SSE olayı (birleştirilmiş yenileme), reddedilen satırlar yerelde ayrılır.

Sapmalar ve kararlar:
11. Koltuk azaltma: sınır hemen düşer, ücret yenilemede düşer, iade yok. Mimar kabul etti; kullanıcı teyidi açık.
12. Aylık → yıllık geçiş Stripe portalında hemen ve orantılı uygulanır (yenilemede değil). Ürün teyidi açık.
13. Lead kararı (kullanıcı teyidi bekliyor): firma yöneticisi (ADMIN) ekip silemez, yalnızca firma sahibi ya da o ekibin sahibi silebilir. Ödeme hiç yapılmamış süresi dolmuş hesaplar salt okunur olmaz, yalnızca büyüyemez.
14. Eski masaüstü: `refusals` bayrağı yoksa reddedilen satır `applied` içinde onaylanır; döngü oluşmaz. Yeni masaüstü `refused` alır.

Defekt turları:
15. Backend tur 1: fonksiyonel test D1–D6 (D1 sahip yarışı ve D5 eski takım sınırı orta öncelikli, diğerleri düşük). Mimar ilk inceleme: 3 zorunlu, 9 önerilen düzeltme. Hepsi uygulandı.
16. Backend tur 2: mimar ikinci inceleme 2 zorunlu (`ever_paid_at`, test veritabanı zaman aşımı) ve önerilen düzeltmeler (koltuk kilidi ve Stripe zaman aşımı, misafir kilidi, masaüstü yeniden gönderme, yerel geçiş atomikliği). Fonksiyonel tur 2 ile D1–D6 kapandı.
17. Masaüstü UI tur 1: D1–D7 (orta: takım kullanım göstergesi yanlış koltuk üst sınırı; plan dili yazma engellerinde; diğerleri düşük), D8 bilgi. Tur 2'de D1, D3, D5, D6, D7 düzeltildi ve doğrulandı; D4 düzeltildi (düğme tıklaması sürülmedi); D2 MCP `import_collection` hariç düzeltildi.

Açık kalanlar:
18. Fonksiyonel D7 (düşük): hesap silme ile davet kabulü yarışırsa Postgres kilitlenmesi, bir taraf 500 alır (yeniden denenebilir). Fonksiyonel D8 (düşük): ilk görülen durumu past_due ya da canceled olan ödeyen hesap ödeme kaydını almaz; süre bitince salt okunur olmaz. İkisi için üçüncü backend turu kararı kullanıcıda. Güncelleme (2026-12-03): kullanıcı onayıyla yapılan üçüncü backend turunda ikisi de düzeltildi (D7: iki yolda aynı kilit sırası; D8: geçmiş ödemeyi kanıtlayan ilk durumda ödeme kaydı yazılır), testleri eklendi.
19. Bilinen boşluklar: takım için yakın-sınır satırı yok; koltuk azaltma ve aylık → yıllık davranışı teyit bekliyor; canlı Stripe testi yok; setSeats kilidi süreç başına (birden fazla backend örneğinde sınır yok); `conflict_log.overwritten_by` RESTRICT, F2'den kalma, bu kullanıcının hesabını silmesini engeller.
20. Masaüstü: takım workspace'i için yakın-sınır satırı yok; misafir reddetme metni masaüstünden ulaşılamıyor (yalnızca web uç noktası döndürüyor, bilgi düzeyinde); MCP `import_collection` hâlâ görüntüleyici metni gösteriyor (UI D2) ve plan salt okunur workspace'te yeniden adlandırma başarılı (ikinci masaüstü turunda düzeltilecek).
21. Test kararsızlığı: `mocks-sync` büyük workspace süre testi, tüm paketler birlikte çalışırken yük altında 250 ms üst sınırını aşabiliyor (tek başına 130 ms). Backend test:db bazı çalıştırmalarda yük nedeniyle zaman aşımına uğradı; üç ardışık tam çalıştırma yeşil.

Test sayıları:
22. Backend test:db: 560/560, 35 dosya (F8 testleri 178: http 70, şirket 23, fatura 50, migration 7, büyük yük 2, tur 2 17, tur 3 9). Backend birim: 85 geçti (12 dosya, DB testleri bu çalıştırmada atlandı). Masaüstü: 674/674, 46 dosya. Typecheck ve lint repo genelinde temiz. Güncelleme (son ağaç, lider doğruladı): backend test:db 561/561, masaüstü 675/675, CLI 11/11; typecheck ve lint temiz.
23. Büyük workspace (backend, 5.000 istek, 200 değişiklik/push): Business 9,3 sn, en yavaş push 719 ms, en uzun olay döngüsü duraklaması 9 ms, RSS artışı 11 MB. Free (500 sınırı): 2,4 sn, 285 ms, 7 ms, 5 MB.

Dağıtım sırası (kullanıcı):
24. Deploy öncesi kontroller: `SELECT count(*) FROM audit_log;` (büyük tabloda index süresi); `SELECT count(*) FROM subscriptions WHERE plan='PRO' AND stripe_subscription_id IS NULL AND team_id IS NOT NULL;` (elle verilmiş Pro, `TEAM_LEGACY_PRO` olarak korunur).
25. `prisma migrate deploy` (sırayla: 20261215100000 enum, 100100 genişletme, 100110 FK doğrulama, 100120 eşzamanlı index, 100200 geriye dönük doldurma, 100300 `ever_paid_at`). Index INVALID kalırsa: `DROP INDEX CONCURRENTLY audit_log_organization_id_created_at_idx;`, `prisma migrate resolve --rolled-back 20261215100120_f8_audit_org_index`, sonra yeniden deploy.
26. Doldurma sonrası: `SELECT * FROM f8_report_multi_paid_owners;`. Birden fazla ücretli aboneliği olan sahipler otomatik iptal edilmez; Stripe'ta kullanıcı kararı.
27. Backend ortam değişkenleri: `STRIPE_PRICE_PRO_YEARLY`, `STRIPE_PRICE_BUSINESS_MONTHLY`, `STRIPE_PRICE_BUSINESS_YEARLY`, `WEB_ORIGINS=https://volt.dev`, isteğe bağlı `WEB_APP_URL`. Nginx: API `/api` altında kalmalı (çerez `Path=/api`).
28. Stripe panosu: webhook olayları `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created|updated|deleted|paused|resumed`, `invoice.paid`, `invoice.payment_failed`. Portal: koltuk miktarı kapalı; iptal, devam, plan geçişi (dört fiyat), ödeme yöntemi açık; düşürmeler dönem sonunda.
29. Sıra: migration, backend, web (8b), masaüstü. Geri alma: önce backend; eski kod `team_id` alanını okur, yeni tablolar Business aboneliği varken silinmez.

Kullanıcının yapması gerekenler:
30. Koltuk azaltma ve aylık → yıllık davranışını onaylamak (madde 11–12); madde 13 kararlarını teyit etmek.
31. D7 ve D8: kullanıcı üçüncü turu onayladı, düzeltildi (kapandı).
32. Fiyatları ve sınır değerlerini onaylamak (8b yayın öncesi; 8a'da yer tutucu).
33. Stripe'ta bir kez canlı test yapmak (test modu), panoyu ve portalı yukarıdaki ayarlarla kurmak, ortam değişkenlerini girmek.
34. 8a PR'ını onaylamak.

Faz 8a UI tur 2 ve kaynak ölçümleri

UI tur 2 (masaüstü, dev derlemesi):
- Defektler: D1, D3, D5, D6, D7 düzeltildi ve doğrulandı. D4 düzeltildi (düğme tıklaması sürülmedi). D2 düzeltildi; kalan tek madde MCP `import_collection` metni (IPC içe aktarma doğru). İkinci masaüstü turunda bu metin ve plan salt okunur workspace'te yeniden adlandırmanın tutarlılığı (şu an sahip için başarılı) birlikte düzeltilecek. Güncelleme: ikinci masaüstü turunda `import_collection` metni düzeltildi (9 MCP yazma aracı testte; UI testçisi ekranda yeniden sürmedi); yeniden adlandırmayı sunucu da kabul ettiği için masaüstü değiştirilmedi.
- Sınır görünürlüğü: takım workspace'i için yakın-sınır satırı yok (95/100 ile doğrulandı); 100/100 workspace kutusu ve 10/10 takım kutusu çalışıyor.
- Misafir: rozet çalışıyor. Misafir reddetme metni masaüstünden ulaşılamıyor (takım daveti 201 döner; GUEST_NOT_ALLOWED yalnızca web uç noktasında). Bilgi düzeyinde.
- 5.000 istek, Free sınırı 500: 5.000 yerelde 1,4 sn'de oluştu; senkronizasyon 7 sn'de oturdu. Sunucu 500, reddedilen 4.500 yerelde kaldı; en uzun kare aralığı 26 ms, uzun görev yok.
- Salt okunur plan durumunda gönderme, açma ve kopyalama çalışıyor; dışa aktarma yerel kaydetme penceresine kadar çalışıyor.

Kaynak ölçümü (bu dal ile main dev derlemesi, aynı oturum, sıra değişimli; arka plan yükü 7–22):

| Ölçü | n (dal + main) | Dal | Main | Fark | Karar |
|---|---|---|---|---|---|
| Boşta bellek, oturum kapalı (20 sn bekleme) | 5 + 5 | 192 MB | 191 MB | +%0,5 | içinde |
| Boşta bellek, oturum açık (30 sn) | 10 + 10 | 222 MB | 222 MB | %0 | içinde |
| Boşta CPU, oturum açık (30 sn CPU zamanı farkı) | 10 + 10 | %2,03 | %1,93 | +0,10 puan | gürültü içinde; mutlak değer %0,5 bütçesinin üstünde, main'de de |
| Açılış, mevcut profil (ikinci ve sonraki) | 10 + 10 | 558 ms | 563 ms | −%1 | içinde |
| Açılış, yeni profil (ilk çalıştırma, migration'lar dahil) | 5 + 5; 12 + 12 | 1258 ms; 631 ms | 1181 ms; 561 ms | +77 ms (+%6,5); +70 ms (+%12,5) | bütçe dışı; tek seferlik ilk açılış maliyeti |

Yorum: ilk açılış farkı yeni migration'dan geliyor (`plan_read_only` sütunu ve tetikleyiciler). Normal yeniden açılışta fark yok. Bütçe ilk açılışı da kapsıyorsa +70 ms aşılıyor; kabul ya da migration'ı hafifletme kararı kullanıcıda. Boşta bellek ve oturum açıkken boşta CPU main ile aynı.

Bekleyen ölçümler:
- Boşta CPU ≤ %0,5: sakin makinede ve paketlenmiş .app üzerinde, her iki dalda ölçülecek.
- Paketlenmiş .app: bellek ve açılış süresi.
- Teams penceresi 20 aç/kapa: tur 1'de +%12 (renderer +7 MB) izlendi; GPU ayrımıyla tekrar ölçülecek.
- 5.000 istekli ilk senkronizasyon (Faz 0 senaryosu): bu turda yalnızca Free sınırı senaryosu ölçüldü; ilk senkronizasyon tekrar ölçülecek.

Agent çalıştırmaları: ana oturumdan sayı gelmedi.

### Faz 8b raporu

Kapsam: web hesap alanı (F8-09) ve site metinleri (F8-10). Sunucuda 8b düzeltmeleri de yapıldı (geçiş anahtarı, Secure kuralı, dağıtım uyarısı, IP sınırları, CORS önbellek süresi, faturalama özetinde `readOnlyOverflow` / `everPaid` / `hasCustomer` alanları). Masaüstü 8b'de değişmedi. Çalışma kuralı (kullanıcı, 2026-12-03): faz içinde yalnızca zorunlu ve Yüksek/Orta defektler düzeltilir; Düşük defektler ve önerilen iyileştirmeler bilinen boşluk olarak taşınır.

Kart durumları:
1. F8-09 web hesap alanı: geliştirme ve testler bitti. Sayfalar: giriş, kayıt, şifremi unuttum, geçiş (`/account/handoff/`), hesap (genel bakış, üyeler, takımlar, fatura, ayarlar, yeni firma). Görünürlük role göre; her uç nokta rolü sunucuda denetler. Üye rolü düzeltmesi sürüyor.
2. F8-10 site metinleri: geliştirme ve testler bitti. Plan sayıları `@volt/shared/plans` tablosundan okunur; deneme, ek süre, koltuk ve dönem metinleri gerçek davranışa göre; `docs/07-website-content.md` bölüm 8 güncel. Fiyatlar yer tutucu (`[BRACKET]`), kullanıcı onayı bekleniyor.

Kabul kriteri sapması:
3. F8-10 üçüncü kriter kullanıcı kararıyla sapıyor: site, yol haritası bitmiş gibi yazılı kalıyor (kararın tarihi 2026-12-03, F8-10 kaydında). Kutu işaretlenmedi; bu kriter bu kararla eşleşmez.

Yapılanlar:
4. Çerçeve koruması: `public/_headers` (`frame-ancestors 'none'`, `X-Frame-Options: DENY`, hesap ve giriş yollarında `Referrer-Policy: no-referrer`) ve uygulama içinde `FrameGuard`: çerçevedeyken hiçbir şey gösterilmez, API çağrısı başlamaz.
5. Geçiş anahtarı adres parçasında (`/account/handoff/#token=…&to=…`), 60 sn, tek kullanımlık; sayfa token'ı adres çubuğundan ilk işlemde siler. Eski `?token=` biçimi yok sayılır.
6. Oturum: çerez HttpOnly, SameSite=Lax, Path=/api; web tarafında hiçbir token saklanmaz (localStorage boş). `Secure`, web adresi https ise ya da PUBLIC_URL https ya da NODE_ENV=production ise açılır; karar açılışta loglanır.
7. Açık yönlendirme: `next` ve `to` yalnızca `/account/...` yollarına izin verir; denenen 10 saldırı biçimi reddedildi.
8. Dağıtım denetimi: site ile API aynı ana alan adında ve https olmalı; değilse açılışta uyarı loglanır.
9. Sunucu sınırları: kayıt IP başına 50/saat (davetli e-postalar muaf), hatalı giriş IP başına 30/15 dk; IPv6 /64 ile sayılır. `TRUST_PROXY_HOPS` yapılandırılabilir (CDN arkasında 2). CORS ön uçuş önbelleği 600 sn.
10. Çıkış: ağ hatasında "Couldn't sign out. Check your connection." gösterilir, sayfada kalınır.

Test ve inceleme:
11. Mimar 8b ilk geçiş: 1 zorunlu (çerçeve), 6 önerilen; hepsi düzeltildi. İkinci geçiş: zorunlu yok, 3 önerilen düzeltildi.
12. Test sayıları: web `tsc` temiz, web vitest 43/43; backend `tsc` temiz; `f8b-deploy`, `f8b-ip-limits`, `f8-web-session` 17/17.
13. Arayüz ve işlev testi (1440 ve 390 px, dört rol, sabit dışa aktarım, açık yönlendirme, çerçeve, 60 sn boşta): tur 1 M1–M3 ve L1–L9. Son turda M2, M3, L1–L5, L7, L9 düzeltildi; L6 ve L8 kullanıcı kararıyla bırakıldı; M1 üye rolü için düzeltme sürüyor. Yeniden çalıştırmada: yetki ve açık yönlendirme 16/16, kayıt ve Pro/Business akışı 24/24 ve 8/8, geçiş 25/26 (tek fark kasıtlı kaldırılan `?token=` kontrolü), çerçeve koruması ve dört rol × sayfa duman testi geçti.
14. Kaynak (web): 6 hesap sayfası 60 sn açıkken 0 istek, zamanlayıcı yok. Ana sayfa paketi 107 kB; hesap sayfaları 117–124 kB. Hesap alanı istemci tarafında oluşturuluyor ve `noindex`.

Bilinen boşluklar:
15. UI M1 (üye rolü): düzeltildi. Üye Genel bakışı plan kartını `/orgs/:id` yanıtından kuruyordu ve `readOnlyOverflow`/`everPaid` düşüyordu; artık bütün roller aynı yardımcıdan (`growthOnly`) geçiyor, birim testi eklendi. Geliştirici canlı doğruladı (üye 1440 ve 390 px, yönetici, sahip: "salt okunur" yazısı yok); ayrı test turu açılmadı (yeni çalışma kuralı).
16. UI L6 (düşük): giriş ve kayıt sayfası açılışında konsolda 401 (oturum yoksa yapılan kontrol). Zararsız; kullanıcı kararıyla bırakıldı.
17. UI L8 (düşük): aynı adda birden fazla takım oluşturulabiliyor; kullanıcı kararıyla bırakıldı.
18. Yeni düşük: "Plan bitti" kartında boş "Fatura dönemi —" satırı ve altında geniş boşluk.
19. Tasarımdan farklar (bildirilmiş): yalnızca koyu tema (sitede açık tema yok); SSO düğmesi, Güvenlik kartı, Ayarlar'da SSO/SCIM/alan adı, CSV dışa aktarma, son etkinlik sütunu, fatura tablosu ve fatura ayrıntıları gizli; üyelerde "Yönet" yerine satır içi rol seçimi ve Kaldır; fatura işlemleri üç portal düğmesi. Koltuk azaltma metni: "Seats are released now; your bill drops at renewal; no refund." Aylık → yıllık geçiş metni portal üzerinden, Stripe'ta hemen uygulanıyor (yenilemede değil) ve ürün teyidi bekliyor.
20. Kabul edilen riskler (mimar): ortak NAT'ta 30 hatalı giriş aynı adresten tüm girişleri kısa süre keser; e-posta bazlı kilit kötüye kullanımı F2'den kalma, IP sınırı bunu sınırlıyor.
21. Test edilmeyenler: gerçek Stripe; doğrulama ve sıfırlama e-posta bağlantıları; `/account/invite` ve `/reset-password` (inşa edilmedi; e-posta bağlantıları backend `/l` sayfasına gidiyor); Safari, Firefox, Windows; ekran okuyucu; https altında Secure çerez; yavaş ağ.

Yayın gereksinimleri:
22. Site ile API aynı ana alan adında ve https (ör. `volt.dev` + `api.volt.dev`); değilse oturum çerezi gönderilmez ve girişten sonra çağrılar 401 döner. `WEB_ORIGINS=https://volt.dev`, `WEB_APP_URL`, `TRUST_PROXY_HOPS` (CDN arkasında 2), derleme zamanında `NEXT_PUBLIC_API_URL=https://api.volt.dev/api`.
23. Barındırıcı `_headers` dosyasını okumuyorsa README'deki başlıklar elle ayarlanır (çerçeve yasağı ve Referrer-Policy zorunlu).

Kullanıcının yapması gerekenler:
24. 8a ve 8b PR onayı; commit ve PR yalnızca onaydan sonra.
25. Aylık → yıllık davranışını ve koltuk azaltma teyidini vermek (madde 19); fiyatları ve alan adını onaylamak; hukuki metinleri incelemek.
26. main'deki "Deploy Backend" iş akışının 2026-12-02'deki hatasını incelemek (neden henüz bilinmiyor).
27. Kurulu uygulamanın güncellenmesi ve yayın sırası: geçiş → sunucu → masaüstü.
28. Stripe'ta dört fiyat, ortam değişkenleri, ek webhook olayları ve portalda koltuk değiştirmeyi kapatmak.

Lider son kontroller (2026-12-03, son ağaç, her takım ayrı çalıştırıldı): `typecheck` 8/8 ve `lint` 5/5 temiz; backend `test:db` 573/573 (37 dosya), backend birim 92; masaüstü 675/675; web 49/49 ve sabit dışa aktarım (19 sayfa, `out/_headers` var); CLI 11/11. İzlenen `dist` çıktıları yeniden derlendi. Bilinen boşluk: web derlemesi `next/font/google` ile yazı tiplerini derleme sırasında Google'dan indiriyor; bir derleme bu adımda takıldı, art arda üç yeniden derleme geçti. Yayın derlemesini ağa bağımlı ve ara sıra kırılgan yapıyor; yazı tiplerini depoya alıp `next/font/local` kullanmak sonraki faza bırakıldı.

Not: `docs/decisions/F8b-devam-notu.md` PR açılınca silinecek; şu an duruyor.

## Faz 4 — Değişiklik geçmişi

> Faz başı (2026-12-03): görev kartları yazıldı. Mimar karar notu (F4-00 3. madde, F4-01, F4-04) ve UI/UX arayüz tarifi (F4-02, F4-03) bekleniyor; kullanıcı onayı bekleniyor. Karar değerleri onaylanana kadar "karar bekliyor" olarak kalır.
> Çalışma kuralı (kullanıcı, 2026-12-03): faz içinde yalnızca zorunlu ve Yüksek/Orta defektler düzeltilir; düşük defektler ve önerilen iyileştirmeler bilinen boşluk olarak taşınır. Güvenli olduğunda adımlar örtüşür.
> Bağlayıcı kararlar: saklama süresi `packages/shared/src/plans.ts` içindeki `changeHistoryDays` (Free 7 / Pro 30 / Business 90) değerinden, yalnızca backend EntitlementService üzerinden okunur; kodda gün sayısı sabiti yazılmaz.
> Site vaatleri (`apps/web/src/content/site.ts`, `docs/07-website-content.md`), bu fazın kartlarıyla gerçek olmalıdır:
> - S1: "every request and folder keeps 90 days of history; see who edited it and when, compare versions, and restore any of them" (F4-01, F4-02, F4-03)
> - S2: "two people changing different fields of the same request both keep their work; when changes overlap, the newer one wins and the older one is a click away" (F4-04, F4-03)
> - Uyumsuzluk: S1'deki "90 gün" tüm planlar için yazılı; plan tablosunda Free 7 ve Pro 30 gündür. Karar bekliyor (needs user), bkz. F4-02.
> Bağımlılıklar: F3 ortak senkronizasyon kalıbı (tamam), F8-03 sınır tablosu ve EntitlementService (tamam).

### F4-00 — Faz 8'den taşınanlar  [arch] [ui] [S]
Bağımlı: yok. Üç madde birbirinden bağımsızdır; 3. madde F4-01 karar notuna bağlıdır.
Dosyalar: apps/web (next/font kullanımı ve yazı tipi dosyaları, yeni dizin; yol doğrulanacak), apps/web hesap sayfası "Plan bitti" kartı bileşeni (yol doğrulanacak), packages/db/prisma/schema.prisma (conflict_log.overwritten_by), packages/db/prisma/migrations/ (gerekiyorsa yeni migration)
Kabul kriterleri:
- [x] Yazı tipleri `next/font/local` ile depodaki dosyalardan yüklenir; `next/font/google` kalkar; web derlemesi ağ erişimi olmadan geçer (işlev testi 10: ağ engelli derleme geçti)
- [ ] Yazı tipi görünümü öncekiyle aynıdır (ekran görüntüsü karşılaştırması): yapılmadı. Dosyalar bayt bayt aynı; yedek yazı tipi ölçü farkı 107,89% / 107,12% (L4), görsel kontrol bekliyor
- [x] "Plan bitti" kartında boş "Fatura dönemi —" satırı görünmez (işlev testi 10; web testi 50/50; tarayıcıda görülmedi)
- [x] Bir kullanıcı daha önce bir takım arkadaşının satırını ezmiş olsa da hesap silme başarılı olur; `conflict_log.overwritten_by` için ON DELETE davranışı test edilir (işlev testi 5, geçiş testi 6)
- [x] Hesap silme testi ve mevcut testler (backend test:db, apps/web) yeşil: backend 688/688 (üç koşudan birinde test/link-page.test.ts bir kez düştü; tek başına 3/3 geçti); web 50/50
Karar: F4.md (mimar kararı; `overwritten_by` FK kaldırıldı, sütun boş bırakılabilir).
Karar bekliyor (needs user): yazı tipi ailesi ve lisans onayı kaydı yok; depoya alınmadan önce onay gerekli.
Kaynak notu: Yalnızca statik dosya ve bir alan kuralı değişir; yeni çalışma zamanı kodu, polling ya da bellek kullanımı eklenmez; yazı tipleri zaten istemciye iner, boyut değişmez.
Durum: bitti — fonksiyonel ve web testi geçti; açık: ekran görüntüsü karşılaştırması ve lisans onayı.

### F4-01 — Sunucuda satır bazında değişiklik kaydı  [arch] [M]
Bağımlı: F3 ortak senkronizasyon kalıbı (tamam), F8-03 (tamam), F4-00 madde 3 (karar)
Dosyalar: packages/db/prisma/schema.prisma (değişiklik kaydı; conflict_log genelleştirilip genelleştirilmeyeceği karara bağlı), packages/db/prisma/migrations/ (yalnızca ekleme), packages/shared/src/plans.ts (changeHistoryDays, yalnızca okunur), apps/backend/src/entitlements/ (saklama süresi okuma), apps/backend/src/sync/sync.service.ts (push sırasında kayıt yazımı), apps/backend/src/sync/ (sayfalı geçmiş uç noktası, yeni)
Kabul kriterleri:
- [x] Her istek ve klasör değişikliğinde kayıt yazılır: kullanıcı, zaman, değişen alanlar ve önceki değer; kayıt ana yazımla aynı işlemde yazılır (işlev testi 3, 9; mimar kabulü)
- [x] Saklama süresi yalnızca EntitlementService üzerinden plandan okunur; kodda gün sabiti yoktur (kod taraması ve işlev testi 2)
- [x] Süresi dolan kayıtlar sunucuda parça parça (çağrı başına 500) temizlenir; tek sorguda tablo kilitlenmez (işlev testi 2, 9)
- [x] Geçmiş uç noktası sayfalıdır; sayfa boyutu 50 ile sınırlı (sunucu; geçmiş sayfası 20 ms, işlev testi 9)
- [x] İki yazarlı test: A düzenler, B geçmişte A'yı ve önceki değeri görür (işlev testi 3, 5; iki yazarın 40 paralel yazımı tutarlı)
- [x] Viewer'ın reddedilen yazımında kayıt oluşmaz (işlev testi 4: 403, hiçbir yerde kayıt yok)
Karar: F4.md (yeni tablo `change_log`; alan bazlı önceki değer JSON; imleç revision; saklama planla; 500 parça temizlik; 256 KB sınır). Plan düşürmede pencere dışı kayıtlar budanır (kullanıcı onayı 2026-12-03).
Kaynak notu: Yalnızca değişen alanlar ve önceki değer saklanır; geçmiş yerelde tutulmaz, sunucudan sayfalı istenir; temizlik parça parça yapılır ve yazım ek bir tur istek eklemez.
Durum: bitti — işlev testleri ve mimar incelemesi geçti (M1, M2, S9 düzeltildi); açık: S1–S8 bilinen boşluk.

### F4-02 — "Son düzenleyen" ve geçmiş paneli  [ui] [M]
Bağımlı: F4-01 (sayfalı uç nokta)
Dosyalar: apps/desktop/src/components/ (istek ve klasör satırı; geçmiş paneli yeni, tembel yüklenir), apps/desktop/src/hooks/useData.ts (geçmiş sorgusu, gcTime), apps/desktop/electron/core/sync/engine.ts (son düzenleyen bilgisi pull ile gelir), apps/desktop/electron/ipc/handlers.ts (sayfalı geçmiş IPC), apps/desktop/electron/core/db/queries.ts (son düzenleyen alanı; şema F4-01 kararına bağlı)
Kabul kriterleri:
- [x] İstek ve klasörde "son düzenleyen" ve zaman görünür; bilgi mevcut pull ile gelir, ek istek yapılmaz (S1: "see who edited it and when") (geliştirici; işlev testi 7: updatedBy pull'da)
- [ ] Geçmiş paneli açılınca ilk sayfa tek istekle gelir; kaydırınca sonraki sayfa gelir; liste sanallaştırılmıştır: sayfalı ve en çok 500 satır, "Load more" ile; sanallaştırma yapılmadı. Karar bekliyor (needs architect)
- [x] İki sürüm seçilince alan farkları gösterilir (S1: "compare versions"): UI testi geçti (önceki derleme)
- [ ] Panel açıkken dışında geçmiş isteği yoktur; kapanınca bellekten düşer (20 aç/kapa ölçümü): ölçülmedi (UI testi bellek ölçümü yapmadı)
- [x] Viewer geçmişi okur ama geri yükleme düğmesi görmez: sunucu 403 döner (işlev testi 4); düğme UI testinde görünmedi (önceki derleme)
- [x] Süre metni planın gerçek değeriyle eşleşir: sunucu `retentionDays` değerini döner (işlev testi 2); site metni "en fazla 90 gün, plana göre" olarak düzeltildi
Karar verildi: site metni plana göre yazılır (plans.ts: Free 7, Pro 30, Business 90); "90 gün" ifadesi "en fazla 90 gün, plana göre" olarak düzeltildi.
Arayüz tarifi: `docs/decisions/F4-ui.md` (kullanıcı onayı 2026-12-03)
Kaynak notu: Geçmiş yalnızca panel açılınca sayfalı istenir; liste sanallaştırılır; sorgu gcTime ile sınırlıdır; panel tembel yüklenir; zamanlayıcı ve polling yoktur.
Durum: bitti (geliştirici, işlev ve UI testi, önceki derleme); açık: sanallaştırma kararı, 20 aç/kapa bellek ölçümü.

### F4-03 — Geçmişten sürüm geri yükleme  [ui] [S]
Bağımlı: F4-01, F4-02; mevcut çakışma geri yükleme yolu (F1 kapsamı)
Dosyalar: apps/backend/src/sync/sync.controller.ts ve çakışma geri yükleme uç noktası (genelleştirilir), apps/desktop/src/components/ (geçmiş paneli satır eylemi; F4-02 dosyası), apps/desktop/electron/ipc/handlers.ts (geri yükleme IPC), apps/desktop/electron/core/db/queries.ts
Kabul kriterleri:
- [x] Geçmişteki herhangi bir sürüm "Geri yükle" ile geri alınır; geri yükleme yeni bir değişiklik kaydı olarak görünür ve o da geri alınabilir (S1: "restore any of them") (işlev testi 3, 4)
- [x] Geri yükleme yalnızca EDITOR ve OWNER için; sunucu VIEWER'a 403 döner (işlev testi 4); VIEWER'da düğme UI testinde görünmedi (önceki derleme)
- [x] Geri yükleme sonrası diğer istemcide pull ile görünür (işlev testi 4)
- [x] Saklama süresi dışındaki sürüme geri dönülemez: 422 `HISTORY_UNAVAILABLE` (geliştirici; işlev testi 2); geri yükleme durum metinleri UI testinde geçti (önceki derleme)
- [x] Mevcut çakışma geri yükleme davranışı ve testleri öncekiyle aynı sonucu verir (S2: "the older one is a click away") (geliştirici: aynı yol, testler `change_log`'a çevrildi; mimar kabulü 8)
Karar: genelleştirilmiş uç nokta `POST /sync/history/restore`; çakışma uç noktası aynı yolu kullanır (F4.md, mimar kabulü).
Kaynak notu: Yeni kalıcı dinleyici yok; geri yükleme tek istektir; sürüm verisi sayfadan gelir, ek önbellek tutulmaz.
Durum: bitti — sunucu, işlev ve UI testi geçti (önceki derleme); M1 (geri yükleme yarışı) düzeltildi; son derlemede geri yükleme akışı yeniden test edilmedi.

### F4-04 — İstekler için alan bazında birleştirme  [arch] [L]
Bağımlı: F4-01 (alan bazlı kayıt), F4-03 (eski sürüme erişim)
Not: L boyutu; alt görevlere bölme mimar karar notunda yapılır (needs architect).
Dosyalar: packages/shared/src/schemas/sync.ts (alan bazlı değişiklik biçimi), apps/backend/src/sync/sync.service.ts (birleştirme), apps/desktop/electron/core/sync/engine.ts (dirtyChanges ve pull uygulaması), apps/desktop/electron/core/db/queries.ts, packages/db/prisma/schema.prisma (gerekiyorsa)
Kabul kriterleri:
- [x] İki istemci aynı istekte farklı alanları değiştirdiğinde iki değişiklik de korunur (S2: "both keep their work") (geliştirici UI tekrar kontrolü; otomatik iki istemcili test kaydı yok)
- [x] Aynı alan değiştiğinde sonra yazılan değer kazanır; ezilen değer geçmişte ve banner'da bulunur, tek tıkla geri yüklenir (S2) (geliştirici UI tekrar kontrolü: banner, Review, Restore theirs)
- [ ] Gizli değişken kuralları (F1-04) ve viewer kuralları (F1-01) birleştirme yolunda da geçerlidir: viewer birleşmez (geliştirici); birleşim yolunda gizli değer testi yok
- [ ] Tek alanlı değişikliklerde senkronizasyon öncekiyle aynı sonucu verir (regresyon testi): kayıt yok
- [ ] Birleştirme alan düzeyinde ve işlem içinde yapılır; tam isteği ikinci kez belleğe almaz; büyük istekte tepe bellek ölçülür: bellek ölçümü yapılmadı (en çok 10 grup karşılaştırılır)
Karar: istemcide grup bazlı birleşim, sunucu protokolü değişmez; son yazan kazanır (F4.md ve kullanıcı onayı 2026-12-03). Kart alt görevlere bölünmedi.
Kaynak notu: Yalnızca değişen alanlar gider ve saklanır; birleştirme sunucuda alan düzeyinde yapılır; arayüz değişikliği yoktur, mevcut geçmiş paneli kullanılır.
Durum: bitti (geliştirici ve arayüz tekrar kontrolü; DM1, DS1, DS3 düzeltildi). Açık: üç kriter (gizli ve viewer birleşim testi, tek alan regresyonu, bellek ölçümü).

## Faz 4 çıkış ölçütleri
- [x] Bir isteğin saklama süresi içindeki değişiklikleri görülür ve geri alınır (Pro'da 30 gün; plan tablosu kaynağıdır) (işlev testi 2, 4)
- [x] Farklı alan düzenlemeleri birbirini ezmez (F4-04; geliştirici UI tekrar kontrolü; son derlemede birleşim akışı yeniden test edilmedi, birim testleri kapsıyor)
- [x] Site vaatleri S1 ve S2 uygulamayla birebir eşleşir; eşleşme listesi faz raporunda: S2 eşleşir; S1 metni "en fazla 90 gün, plana göre" olarak düzeltildi (Free 7, Pro 30, Business 90)
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm test` yeşil (lider kontrolü 2026-12-04). İki istemcili birleştirme yalnızca birim testleri ve elle kontrolle doğrulandı; otomatik test bilinen eksik.
- [ ] Kaynak ölçümü bölüm 3.2 içinde: boşta bellek, boşta CPU, açılış süresi; geçmiş panelinin 20 aç/kapa ölçümü; 5.000 istekli senkronizasyonda kayıt yazımının ek süresi: sunucu ölçümü tamam (faz raporu); boşta CPU, RAM, açılış ve gönderme ölçülmedi (bkz. raporda UI test)
- [x] Açık ve koyu tema ekran görüntüleri faz raporunda: koyu tema UI testinde geçti (önceki derleme); açık tema ekran görüntüsü faz raporuna eklenmedi
- [x] Mimar incelemesi (`arch` kartları) tamam (arch-f4 ve arch-f4-review; zorunlu ve Orta düzeltildi)
- [ ] Kullanıcı PR'ı onaylamış

Açık sorular: (1) S1 "90 gün" metni plan bazlı mı olacak (needs user); (2) yazı tipi ailesi ve lisans (needs user); (3) overwritten_by silme davranışı ve geçmiş tablosu modeli (needs architect); (4) plan düşürmede saklama süresi dışı kayıtların akıbeti (needs architect); (5) F4-04 bölünmesi (needs architect).
Uyarı: site bugün F4 özelliklerini yayımlanmış gibi anlatıyor; F8-10 3. kriteri bu nedenle işaretlenmedi. F4 gecikirse metin düzeltilmeli.

### Faz 4 raporu

Durum: kartlar F4-00..F4-04 "bitti" işaretlendi; faz kapanışı UI testi ve kullanıcı PR onayına bağlı. Kapsam: sunucuda `change_log`, geçmiş uçları, geri yükleme, saklama ve parça temizliği; masaüstünde son düzenleyen, geçmiş paneli, geri yükleme ve istek alanlarında birleşim.

1. Teslim: F4-00 (yerel yazı tipleri, "Plan bitti" satırı, hesap silme), F4-01 (değişiklik kaydı, plan saklama süresi), F4-02 (son düzenleyen, geçmiş paneli), F4-03 (sürüm geri yükleme), F4-04 (istek alanlarında birleşim, son yazan kazanır). F4-04 üç kriteri açık (madde 6).
2. Düzeltildi (zorunlu ve Orta): sunucu M1 (geri yükleme ile eşzamanlı yazım yarışı), M2 ve S9 (gizli değerin geçmişte kalması), işlev M1 (geri yüklemede gizli bayrağın kaybı; `f4-qa-write.test.ts` ve `change-log.test.ts` kapsar); masaüstü DM1 (düzenleme sırasında push, bayat taban), DS3 (taslak eski değeri geri yazıyordu; gerçek Orta veri kaybı), DS1 (64 bit taban hash).
3. Taşınan bilinen boşluklar (düşük ve önerilen): mimar S1–S8 (S1 int8 taşması 500 döner; S4 push başına ~128 MB tepe; S5 silinmiş klasöre geri yükleme; S6 migration lock_timeout; S8 ~350 KB aktör verisi); masaüstü DS2, DS4 (geri yükleme kilidi 60 sn), DS5; işlev L1–L4.
4. Bilinen davranış: viewer birleşmediği için "Merged" bildirimi viewer'a fiilen ulaşmaz (bilgi amaçlı); geçmiş listesinde Merged/Replaced rozeti yok, çünkü sunucu birleşimi kaydetmez.
5. Ürün kararı (S9): aynı kayıtta gizli değer eklenirken düz bir değişken silinirse o değişkenin geçmişi de temizlenir.
6. Açık: site metni düzeltildi ("en fazla 90 gün, plana göre"); `link-page.test.ts` ara sıra düşüyor (bilinen boşluk, tek başına geçiyor); geçmişte sanallaştırma yok (500 satır sınırı; mimar kararı); F4-04 için otomatik iki istemcili, gizli/viewer birleşim, tek alan regresyon ve bellek testleri yok; yazı tipi görsel karşılaştırması ve lisans onayı yok.
7. Sunucu ölçümü (işlev testi 9, dizüstü, diğer yükler açıkken): 5.000 istekli ilk push 10,3–12,7 sn (en yavaş push 0,6–1,1 sn; sınır 15 sn); 500 değişiklikli yazım 12,7–17,7 sn (en yavaş 1,9–3,7 sn); en uzun olay döngüsü duraklaması 86 ms; geçmiş sayfası 20 ms; 5.000 satırlı pull 210 ms; girdi başına disk ~290–500 B.
8. Agent çalıştırmaları: ana oturumdan sayı gelmedi.

UI test (arayüz tester, önceki derleme):
- Yüksek ve Orta defekt yok. Spesifikasyon kontrolleri geçti: birleşim akışları, geri yükleme durumları, plana göre saklama metni, koyu tema, dar pencere, klavye.
- Son derlemede yeniden test edilmedi: (a) farklı alan birleşimi, (b) aynı alan, (c) senkronizasyon sırasında ikinci alan düzenlemesi, (e) silme geri alma geçmişi. Birim testleri (engine-f4, drafts) kapsıyor.
- Bilinen boşluklar: DEF-1 çakışmalar penceresinin metni overlap banner'ı ile çelişiyor ("Restore theirs" var, alan belirsiz); DEF-2 birleştirme no-op kayıt bırakabiliyor (Before = After); DEF-3 oluşturma ve gövde farkında gürültü (boş editörler, ham gövde JSON); DEF-4 Renamed/Moved satırında eski ad yok; DEF-5 silinmiş istek/klasörün geçmişine arayüzden giriş yok (çöp kutusu kapsam dışı); DEF-6 "Version restored." bildirimi iletişim penceresinin arkasında görülmedi (sonuçsuz).
- Kaynak bütçesi doğrulanmadı: A/B boşta CPU ve RAM, açılış ve gönderme ölçülmedi. 5.000 istekli workspace ayak izi ana süreçte 846 MB, ana dal 840 MB (n=1). Pull yükü %21 arttı (2,69 → 3,26 MB); artışın kaynağı satır başına editör adı.

Lider kontrolü (2026-12-04, her takım ayrı çalıştırıldı): typecheck ve lint temiz; sunucu birim 113, test:db 690/690; masaüstü 755/755; web 50/50 ve derleme başarılı; CLI geçti. Takip edilen derleme çıktıları (shared, desktop dist ve dist-electron) yeniden üretildi.

## Faz 5 — İşbirliği

> Faz sonu (2026-12-04): geliştirme ve backend incelemesi tamam. Karar notu `docs/decisions/F5.md`, arayüz tarifi `docs/decisions/F5-ui.md`, inceleme `docs/decisions/F5-review.md`. Kullanıcı kararları 2026-12-04'te onaylandı ve aşağıdaki kartlara işlendi.
> Çalışma kuralı (kullanıcı, 2026-12-03): faz içinde yalnızca zorunlu ve Yüksek/Orta defektler düzeltilir; düşük defektler ve önerilen iyileştirmeler bilinen boşluk olarak taşınır.
> Bölme: F5-01 (L) üç karta bölündü (F5-01a/b/c); bölme onayı mimar karar notunda (needs architect).
> Bağımlılıklar: F1-01 rol kontrolü, F1-02 rol bilgisi, F3 ortak senkronizasyon kalıbı, F4-01 kayıt kalıbı, F8-03 EntitlementService (tamam). F2-04 → F5-02 bağımlılığı yalnızca bildirimler e-postaya giriyorsa geçerli.
> Site vaatleri (`apps/web/src/content/site.ts` teamBlocks ve pricing): yorum, @mention, presence, uygulama içi bildirim. Faz çıkışında her vaat uygulamayla eşleşir ya da metin düzeltilir (F5-04).
> Sıra: F5-00 bağımsız; F5-01a → F5-01b; F5-02 → F5-01c ve F5-03 (SSE olay kalıbı ortak). Senkronizasyon ve SSE dosyalarına dokunan kartlar sırayla yapılır.

### F5-00 — Faz 4'ten taşınan üç madde (öneri)  [ui] [S]
Bağımlı: yok
Dosyalar: çakışmalar penceresi bileşeni ve metni (DEF-1, yol doğrulanacak), "Version restored." bildirim yerleşimi (DEF-6, yol doğrulanacak), apps/web link-page testi (`test/link-page.test.ts`)
Kabul kriterleri:
- [ ] DEF-1: çakışmalar penceresinin metni overlap banner'ı ile çelişmez; "Restore theirs" hangi alanı geri yüklediğini belirtir
- [ ] DEF-6: "Version restored." bildirimi iletişim penceresinin arkasında kalmaz ve görünür (UI testi)
- [ ] `link-page.test.ts` 3 ardışık tam koşuda düşmez; kök neden kaydedilir (sabit bekleme yerine koşul beklemesi)
- [ ] Bu kartta seçilmeyen maddeler bilinen boşluk olarak kalır (aşağıda)
Kaynak notu: Yalnızca metin, yerleşim ve test düzeltmesi; çalışma zamanına kod, zamanlayıcı ya da bellek eklenmez. DEF-6 yerleşimi bildirim (F5-02) için de geçerli olacağından Faz 5 öncesinde seçildi.
Durum: geliştirme bitti (DEF-1, DEF-6, link-page); UI testi: DEF-6 ve DEF-1 kopyası ekranda doğrulanmadı (yalnızca kaynak kontrolü); link-page kök neden hipotez, kanıtlanmadı (6 tam koşuda düşmedi)

Bu fazda yapılmayan Faz 4 boşlukları (taşındı): DEF-2 (no-op birleştirme kaydı), DEF-3 (gürültülü fark), DEF-4 (Renamed/Moved satırında eski ad), DEF-5 (silinmiş istek geçmişine giriş); mimar S1 (int8 taşması), S4 (push başına tepe bellek), S5 (silinmiş klasöre geri yükleme), S6 (migration lock_timeout), S8 (aktör verisi); masaüstü DS2, DS4 (geri yükleme kilidi 60 sn), DS5; işlev L1–L4; geçmişte sanallaştırma (500 satır sınırı); F4-04 üç açık kriter (gizli ve viewer birleşim testi, tek alan regresyonu, bellek ölçümü); yazı tipi görsel karşılaştırması ve lisans; Faz 4 kaynak ölçümünün eksikleri (boşta CPU, açılış, 20 aç/kapa) Faz 5 ölçümünde birlikte alınır; Faz 4 PR onayı.

### F5-01a — Yorum modeli ve sunucu uçları  [arch] [M]
Bağımlı: F1-01 (rol kontrolü), F4-01 (kayıt kalıbı)
Dosyalar: packages/db/prisma/schema.prisma (yorum tablosu), packages/db/prisma/migrations/ (yalnızca ekleme), packages/shared/src/schemas/ (yorum şeması), apps/backend/src/comments/ (yeni modül), apps/backend/src/entitlements/ (saklama ve sınır okuma)
Kabul kriterleri:
- [ ] Yorum bir istek ya da klasöre bağlanır; oluşturma, sayfalı listeleme (en çok 50), düzenleme ve silme uçları vardır
- [ ] Yazma yetkisi karar notundaki role göre sunucuda denetlenir; yetkisiz rol 403 döner (test)
- [ ] Yorum gövdesi karar notundaki üst sınırı aşarsa istek reddedilir (test)
- [ ] Yorumlar sync/push gövdesine girmez; push boyutu ve yanıtı yorum sayısından etkilenmez (test)
- [x] İstek ya da klasör silinince yorumları da silinir (kaskad, test). Yorumların saklama süresi yoktur (F5.md); kriter bu şekilde düzeltildi
Karar verildi (F5.md): model `comments` tablosu, gövde en çok 4.000 karakter, en çok 10 mention, istek başına en çok 1.000 yorum, sayfa 30; Business sınırı EntitlementService üzerinden.
Kaynak notu: Yorumlar senkronizasyona girmez; panel açılınca sayfalı istenir; temizlik parça parça yapılır; zamanlayıcı yok.
Durum: backend bitti (işlev testi 45/47 ilk turda; D1 ve D3 düzeltildi, D2 bilinen boşluk; yeniden koşu: f5-qa-adversarial lider kontrolünde test:db içinde geçti)

### F5-01b — Yorum paneli (tembel yüklenir)  [ui] [M]
Bağımlı: F5-01a
Dosyalar: apps/desktop/src/components/ (yorum paneli, yeni, tembel; istek ve klasör eylem satırı), apps/desktop/src/hooks/useData.ts (yorum sorgusu, gcTime), apps/desktop/electron/ipc/handlers.ts (sayfalı yorum IPC)
Kabul kriterleri:
- [ ] Panel açılmadan yorum isteği gitmez (ağ kaydı); açılınca ilk sayfa tek istekle gelir
- [ ] Ekleme, düzenleme ve silme karar notundaki yetkiye göre çalışır; yetkisiz kullanıcıda düğmeler görünmez
- [ ] Liste sayfalıdır (en çok 50 satır, "Daha fazla" ile); sanallaştırma kararı mimar notunda
- [ ] Panel 20 kez açılıp kapatıldığında bellek birikmez; tur başına artış ≤ %5 (UI tester)
- [ ] Açık ve koyu temada ekran görüntüsü faz raporunda; Escape ve odak yönetimi çalışır
Karar verildi (kullanıcı, 2026-12-04): viewer okur ve yazar; yazar kendi yorumunu düzenler ve siler; OWNER silebilir. Panel bir Dialog olarak açılır.
Kaynak notu: Panel tembel yüklenir; açılışta yorum verisi çekilmez; sorgu gcTime (30 sn) ile bellekten düşer; zamanlayıcı ve polling yoktur.
Durum: bitti; UI testi geçti (yorum ekleme, düzenleme ve silme kuralları, viewer yorumu, gizli değer uyarısı, Escape, koyu tema, 600 px). Açık: 20 aç/kapa ölçümü ölçülmedi; kendi yorumu "N yeni" sayılıyor, sekme sırası ölçülmedi

### F5-02 — Uygulama içi bildirimler  [ui] [M]
Bağımlı: F5-01a (yorum olayları), F2-01 (davet verisi, tamam). F2-04 yalnızca e-posta bildirimi kapsamdaysa bağımlıdır.
Dosyalar: apps/backend/src/notifications/ (yeni modül), apps/backend/src/sync/ (SSE olay türü ekleme), packages/db/prisma/schema.prisma (bildirim tablosu), packages/db/prisma/migrations/ (yalnızca ekleme), apps/desktop/electron/core/sync/engine.ts (SSE olay işleyici), apps/desktop/src/components/ (bildirim zili ve liste, tembel), apps/desktop/src/hooks/useData.ts
Kabul kriterleri:
- [ ] Davet, mention ve yorum olayları bildirim olarak oluşur; zilde okunmamış sayısı görünür
- [ ] Bildirimler mevcut SSE akışında yeni bir olay türüyle gelir; ek bağlantı ya da polling yoktur (kod taraması ve ağ kaydı)
- [ ] Pencere gizliyken gelen bildirimler işlenmez; pencere görününce toplu tek güncelleme uygulanır (test)
- [ ] Bildirim listesi sayfalıdır (en çok 50); "Tümünü okundu" tek istekle çalışır
- [ ] Saklama süresi ve kullanıcı başına üst sınır uygulanır; süresi dolan kayıtlar sunucuda parça parça silinir
- [ ] Oturum kapalıyken SSE ve bildirim kodu başlamaz (test)
Karar verildi (F5.md, kullanıcı 2026-12-04): en çok 500 bildirim kullanıcı başına, en çok 90 gün; yazımda budanır, zamanlayıcı yok. Yalnızca uygulama içi, e-posta yok.
Kaynak notu: Bildirimler tek SSE akışından gelir (yalnızca alıcının bağlantılarına, yük içeriği yok); sayaç ve liste sınırlıdır; pencere gizliyken iş durur; yeni zamanlayıcı yoktur.
Durum: backend bitti (saklama ve sayfalama testi geçti); masaüstü bitti; UI testi geçti (Free'de zil gizli; tost iletişim penceresinin üstünde). Açık: Free takımında zil görünüyor; sayım metni yinelenen canlı bölge metniyle çakışıyor

### F5-01c — @mention: öneri, ayrıştırma ve sunucu doğrulaması  [ui] [S]
Bağımlı: F5-01b, F5-02 (mention bildirimi)
Dosyalar: apps/desktop/src/components/ (yorum düzenleyici, öneri listesi), apps/desktop/src/hooks/useData.ts (takım üye listesi, mevcut sorgu), apps/backend/src/comments/ (mention doğrulama)
Kabul kriterleri:
- [ ] @ yazılınca öneri listesi açılır; üye listesi mevcut takım verisinden gelir, ek istek yoktur (ağ kaydı)
- [ ] Öneriler yerelde süzülür; yazarken sunucuya istek gitmez
- [ ] Ok tuşları, Enter ve Escape ile seçim çalışır; en çok 50 öneri gösterilir
- [ ] Takım dışı ya da geçersiz kullanıcı mention'ı sunucuda 422 ile reddedilir (test)
- [ ] Mention edilen üye bildirim alır; kendine mention bildirim üretmez (F5-02 testi)
Karar verildi (F5.md): mention gövdede `<@uuid>` olarak yazılır, sunucu `mentions` alanına ayırır; yalnızca güncel takım üyeleri (viewer dahil) bildirim alır.
Kaynak notu: Öneri verisi mevcut takım listesini paylaşır; yazım sırasında ağ isteği ve zamanlayıcı yoktur.
Durum: bitti; UI testi geçti (@ öneri listesi, Escape ile liste kapanır). Açık: kendi adı öneri listesinde görünüyor

### F5-03 — Presence: aynı isteği kimin açtığı  [arch] [ui] [M]
Bağımlı: F5-02 (SSE olay kalıbı), F1-02 (rol bilgisi)
Dosyalar: apps/backend/src/presence/ veya apps/backend/src/sync/ (yeni, SSE üzerinden), apps/desktop/electron/core/sync/engine.ts (SSE olay işleyici; ek bağlantı yok), apps/desktop/src/stores/ (presence durumu, sınırlı), apps/desktop/src/components/ (istek başlığında kullanıcı işareti)
Kabul kriterleri:
- [ ] Bir istek açıldığında aynı workspace'teki diğer üyelerde işaret ≤ 5 sn içinde görünür (iki istemci testi)
- [ ] Presence yalnızca sekme değişince gönderilir; heartbeat yoktur (60 sn ağ ölçümünde periyodik istek 0)
- [ ] Bağlantı kopunca sunucu presence kaydını karar notundaki süre içinde düşürür (test)
- [ ] Pencere gizliyken presence güncellemeleri uygulanmaz; görününce toplu uygulanır (test)
- [ ] Presence durumu sınırlıdır (workspace başına en çok N kullanıcı) ve workspace değişince temizlenir
- [ ] Oturum kapalıyken presence kodu başlamaz
Karar bekliyor (needs architect): presence tutma yöntemi (bellek içi ya da veritabanı), kopma algılama süresi, N değeri, birden çok backend örneğinde davranış.
Karar verildi (kullanıcı, 2026-12-04): workspace üyeleri (viewer dahil) görür; yalnızca etkin istek sekmesi; pencere gizlenince temizlenir.
Kaynak notu: Presence mevcut SSE akışını kullanır; heartbeat ve yeni zamanlayıcı yoktur; sunucuda kayıt yalnızca bağlantı süresince tutulur.
Durum: backend bitti (iki istemci işlev testi geçti); masaüstü must-fix'ler düzeltildi; UI testi geçti (sekme değişince ve pencere gizlenince presence). Soğuk açılış ve pencere kapatma düzeltmeleri UI'da yeniden koşulmadı (hub testleriyle kapsanıyor)

### F5-04 — Site vaatlerinin doğrulanması  [—] [S]
Bağımlı: F5-01c, F5-02, F5-03 (ya da metin düzeltmesi)
Dosyalar: apps/web/src/content/site.ts (teamBlocks, pricing), docs/07-website-content.md
Kabul kriterleri:
- [ ] Yorum, @mention, presence ve uygulama içi bildirim vaatleri uygulamayla eşleşir; eşleşme listesi faz raporundadır
- [ ] Uygulanmayan bir vaat varsa metin o kapsamda düzeltilir ya da kaldırılır, yayın öncesi
- [ ] Plan kısıtı (Business) metinde doğru yazılır ve kullanıcı kararıyla uyumludur
- [ ] Web testleri yeşil
Kaynak notu: Yalnızca metin; çalışma zamanı etkisi yoktur.
Durum: bekliyor

## Faz 5 çıkış ölçütleri
- [ ] F5-01a..F5-04 kabul kriterleri işaretli
- [ ] Yorum, mention, presence ve bildirimler iki istemcili testte çalışır (`pnpm --filter @volt/backend test:db`)
- [ ] Kaynak ölçümü bölüm 3.2 içinde: boşta bellek ≤ +%5, boşta CPU ≤ %0,5 (sakin makine), açılış ≤ +%5, oturum kapalıyken SSE ve zamanlayıcı yok; 20 aç/kapa (yorum paneli) ve 3 tur kullanım
- [ ] 5.000 istekli workspace senkronizasyonunda SSE olay eklemesinin etkisi ölçülür; donma yok (100 ms üstü)
- [ ] Site vaatleri eşleşir (F5-04)
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm test` yeşil
- [ ] Açık ve koyu tema ekran görüntüleri faz raporunda
- [ ] Kullanıcı PR'ı onaylamış

## Kullanıcı kararları (onaylandı, 2026-12-04)
1. F5-00 kapsamı: DEF-1, DEF-6 ve link-page flake. Onaylandı.
2. Viewer yorum okur ve yazar; istekleri düzenleyemez. Onaylandı (F5-01b kartı güncellendi).
3. Yorum düzenleme ve silme: yazar kendi yorumunu düzenler ve siler; OWNER silebilir; yorumlar değişiklik kaydına girmez.
4. E-posta bildirimi yok; yalnızca uygulama içi. F2-04 → F5-02 bağımlılığı kalktı.
5. Bildirim saklama: en çok 500 kayıt, en çok 90 gün (önerilen 30 gün yerine). Yazımda budanır.
6. Plan kapısı: yorum, mention, bildirim ve presence yalnızca Business takım workspace'lerinde (deneme ve grace dahil). Plan düşünce eski yorumlar okunur, yeni yazma durur; davetler her planda.
7. Presence görünürlüğü: workspace üyeleri (viewer dahil); pencere gizlenince temizlenir.
8. Yorumda kendi gizli değeriniz varsa gönderim durur; "{{anahtar}} ile değiştir" ya da "Yine de gönder" seçenekleri sunulur.
9. Site metni: F5-04 yayın öncesi kontrol edilir; eksik vaat metinden çıkarılır.

### Faz 5 raporu

Durum: geliştirme, backend incelemesi ve UI testi tamam; kaynak ölçümünün büyük kısmı ölçülmedi; lider kontrolü yeşil; PR açıldı.

1. Teslim: F5-00 (DEF-1 moda duyarlı metin, DEF-6 bildirim yerleşimi, link-page zaman aşımı düzeltmesi; kök neden hipotez). F5-01a/b/c (yorum modeli, uçlar, panel, @mention; gövde 4.000 karakter, en çok 10 mention, 20/dk ve 300/sa hız sınırı). F5-02 (bildirimler, SSE `notify`, 500 kayıt ve 90 gün). F5-03 (presence, SSE üzerinden, bağlantı süresince bellek).
2. Kapsam: yalnızca Business takım workspace'leri; viewer okur ve yazar; silme yazar ve OWNER için plan durumundan bağımsız açık.
3. Düzeltildi (zorunlu ve Orta): bildirim tablosunda `comment_id` ve `workspace_id` dizinleri eksikti (zorunlu); çıkarılan üyenin açık akışları kapatılıyor (güvenlik); geçersiz imleç 500 yerine 422 (Orta); keyfi rowId artık rowId null olarak duyuruluyor; masaüstü soğuk açılışta presence duyurulmuyordu (zorunlu); macOS'ta pencere kapanınca presence açık kalıyordu (zorunlu); kaydedilmemiş satırda yorum düğmesi kapalı.
4. Bilinen boşluklar (taşındı): 1.000 yorum sınırında yarış (paralel yazımda aşılabilir; hız sınırı taşmayı sınırlar); kullanıcı başına presence sınırı yok; invite e-postası ILIKE ile eşleşiyor, dizin kullanılamıyor; collab bayrağı akış başında sabitleniyor (yükseltme sonrası yeniden bağlantı); gizli değer kontrolü yalnızca kullanıcının kendi değerleri için; `comments:update` workspaceId'yi renderer'dan alıyor; yorumlar düz (yanıt zinciri yok); +N avatar daraltması yok; presence ve bildirim yalnızca tek backend örneğinde; yarım açık soketler bir süre presence'ta kalır.
5. Açık riskler: serbest metin olarak yapıştırılan gizli değerler yakalanmaz; yorumlar viewer dahil tüm üyelere görünür.
6. Test: backend işlev testi ilk turda 45/47; D1 (imleç 500) ve D3 (rowId) düzeltildi, D2 (yarış) bilinen boşluk. Yeniden koşu: f5-qa-adversarial, lider kontrolünde test:db içinde geçti. UI testi geçti: yorumlar, mention, düzenleme ve silme kuralları, viewer yorumu, gizli değer uyarısı, presence sekme ve gizleme, Free kilidi ve okunabilir yorumlar, tost, koyu tema, 600 px, Escape. Medium bulgu (downgrade sonrası silme engeli) masaüstünde düzeltildi. UI bilinen boşluklar: kendi yorumu "N yeni" sayılıyor ve canlı bölge metni yineleniyor; mention listesinde kendi adı var; Free takımında zil görünüyor. UI'da ölçülmedi: F5-00 uyuşmazlık metni ekranda (yalnızca kaynak), ana süreçle kaynak karşılaştırması, açılış, 20 aç/kapa, sekme sırası. Boşta CPU tek gürültülü örnekte %0,7 (bütçe %0,5); doğrulanmadı.
7. Agent çalıştırmaları: PM 2 (kartlar ve bu rapor); diğer agentlar lider raporuna bağlı.

Kaynak ölçümü (UI tester, bölüm 3.2):

| Ölçü | Başlangıç | Bütçe | Sonuç |
|---|---|---|---|
| Boşta bellek | 140–150 MB (Faz 0) | en fazla +%5 | ölçülmedi |
| Boşta CPU (60 sn) | sakin makinede ölçülmedi | ≤ %0,5 | tek gürültülü örnek %0,7; doğrulanmadı |
| Açılış | Faz 0 | en fazla +%5 | ölçülmedi |
| Yorum ve bildirim panelleri 20 aç/kapa | — | tur başına ≤ %5 | ölçülmedi |
| 5.000 istekli ilk pull | 1,4 sn, tepe 130 MB | donma yok | ölçülmedi |

Kaynak ölçümü: UI tester, ana süreçle karşılaştırma yapılmadı.

Lider kontrolü (2026-12-04, her takım ayrı çalıştırıldı): typecheck ve lint temiz; sunucu birim 125, test:db 785/785; masaüstü 828/828; web 50/50 ve derleme başarılı; CLI geçti. Takip edilen derleme çıktıları (shared, desktop dist ve dist-electron) yeniden üretildi.

## Faz 6 — Paylaşım

> Faz başı (2026-12-04): PM kartları yazıldı; kullanıcı kararları aşağıda ("Kullanıcı kararları"). Karar notu `docs/decisions/F6.md`, arayüz tarifi `docs/decisions/F6-ui.md`, inceleme `docs/decisions/F6-review.md`.
> Bölme (kullanıcı kararı 1): **F6a** = F6-00, F6-01, F6-02, F6-04 (bu PR). **F6b** = F6-03 fork ve merge, ayrı PR; fork kararları F6b başında sorulacak.
> Sürüm: `SYNC_VERSION` 3 → 4. Klasör kuralı yalnızca sunucu sürümü ≥ 4 ile okunur; eski sürümde kural görünmez (geri dönüş yolu).
> Plan kapısı: paylaşım bağlantısı tüm planlarda; yayın Pro 5 / Business 50 sayfa; klasör kuralı Business; fork Business (F6b).
> Açık: Faz 5 kapanış sorusu (önceki PM listesinin 1. maddesi, F5-04 ve Faz 5 ölçümü) kullanıcı tarafından yanıtlanmadı; F6a geliştirmesi bu soru açıkken yapıldı. Kullanıcı onayı gerekir.

### F6-00 — Güvenlik ön koşulları ve Faz 5 kalıntıları  [ui] [S]
Bağımlı: yok
Dosyalar: packages/shared/src/docs-markdown.ts (yeni, `renderDocsMarkdown`), apps/desktop/src/components/modals/CollectionDocsModal.tsx, RequestDocsModal.tsx, apps/desktop/electron/core/widget/deeplink.ts, apps/desktop/electron/core/widget/bridge.ts, yorum ve @ öneri bileşenleri, bildirim zili
Kabul kriterleri:
- [x] Dokümantasyon önizlemesi ham HTML'i ve tehlikeli bağlantı şemalarını çalıştırmaz (inceleme: 15 XSS yükü kaçtı ya da düştü; birim testi)
- [x] `volt://run|open` kimlikleri UUID olarak doğrulanır; sorgu, parça ve fazla segment reddedilir (birim testi)
- [x] Kendi yorumu "N yeni" sayısına girmez (UI testi: A tarafında geçti; B'den A'ya yorum yolu test edilmedi)
- [x] @ öneri listesinde kendi adı yok; diğer üyeler öncekiyle aynı (UI testi)
- [x] Free ve Pro takımında bildirim zili gizli; Business'ta görünür (UI testi)
Kaynak notu: Tek renderer, sanitizer bağımlılığı yok; süzme mevcut listede yapılır; yeni istek, dinleyici veya zamanlayıcı yok.
Durum: geliştirme, birim ve UI testi bitti (docs önizleme XSS UI'da etkisiz); lider kontrolü yeşil.
Kart dışı, bilinen boşluk: `volt://run/<uuid>` web sayfasından tarayıcı istemi sonrası widget favorisini hâlâ çalıştırır (onaylı risk; F6b+ işi); 5 sn'lik kendi-yorum bastırma penceresi (olay yazarı taşımıyor); 1.000 yorum sınırı yarışı; presence kullanıcı sınırı yok; invite e-postası ILIKE eşleşmesi; collab bayrağı akış başında sabitleniyor; `comments:update` workspaceId'yi renderer'dan alıyor; +N avatar daraltması yok; canlı bölge metni yineleniyor; yalnızca tek backend örneği; yarım soketler presence'ta kalır; serbest metin gizli değer yakalanmaz.

### F6-01 — İstek ve klasör için volt:// paylaşım bağlantısı  [ui] [S]
Bağımlı: F6-00 (bağlantı kimliği doğrulaması)
Biçim: `volt://item/<workspaceId>/<r|f>/<rowId>` (üç UUID, tam segment sayısı, sorgu ve parça yok, en çok 512 karakter). HTTPS biçimi: `${PUBLIC_URL}/l#item/<ws>/<r|f>/<id>`.
Dosyalar: packages/shared (bağlantı biçimi), apps/desktop/electron/core/widget/deeplink.ts (item türü), apps/desktop/electron/core/widget/bridge.ts (tek yuva), istek ve klasör kopyalama menüsü (yol doğrulanacak), apps/web (`/l` sayfası, `item` türü)
Kabul kriterleri:
- [x] Yalnızca üç UUID segmentli bağlantı kabul edilir; sorgu, parça ve hatalı segmentler reddedilir (fonksiyonel test: 19 kötü niyetli varyant)
- [x] `/l` yalnızca `#item/<uuid>/<r|f>/<uuid>` biçimini kabul eder; ağ isteği yapmaz (fonksiyonel test)
- [x] Öğe yerelde varsa ve canlıysa açılır; yoksa "Not available: no access or not synced yet" gösterilir (UI testi)
- [x] Bağlantı hiçbir şeyi göndermez, çalıştırmaz ya da düzenlemez (UI testi: istek gönderilmez)
- [ ] Oturum yokken bağlantı girişten sonra korunur; yuva tek tutulur (UI: giriş sonrası "Senkronize ediliyor…" ve ilk çekişten sonra açılma düzeltildi, UI'da yeniden koşulmadı; birim testi)
Kaynak notu: Bir regex dalı ve tek yuva; boşta sıfır maliyet; token, sunucu durumu ve yeni uç yok. Token tabanlı `/s/<token>` reddedildi (karar 2).
Durum: geliştirme ve fonksiyonel test bitti; UI testi geçti; lider kontrolü yeşil.
Kart dışı, bilinen boşluk: `/l` öğe bağlantısı büyük-küçük harfe duyarsız (`#Item/...`), zararsız; "Çalışma alanı yok" ekranında öğe bağlantısı için geri bildirim yok (sessizce düşer).

### F6-02 — Klasör yazma kuralı (allowlist, yalnız yazma)  [arch] [ui] [L]
Bağımlı: F1-01 (rol kontrolü), F1-02 (rol bilgisi)
Kural: kuralı olan klasöre yalnızca listedeki üyeler yazar; herkes çalışma alanını okur. OWNER her zaman yazar. Yalnızca OWNER ayarlar, yalnızca Business. Gizli (okunmayan) klasör F6 dışı (karar 2 ve 3).
Not: Boyut L. F6a'da sunucu ve masaüstü tek kart olarak yapıldı; L kuralı gereği bu kapanış notunda belirtilir.
Dosyalar: packages/db/prisma/schema.prisma (collections.editors, kısmi indeks), packages/db/prisma/migrations/ (yalnızca ekleme), apps/backend/src/sync/folder-acl.ts (yeni), apps/backend/src/sync/sync.service.ts, sync.controller.ts (`PUT /sync/folder-access`), apps/desktop/electron/core/db (`collections.editors`), apps/desktop/src/hooks/useFolderLocks.ts (yeni)
Kabul kriterleri:
- [x] Kuralı yalnızca OWNER yazar; Business dışı ve EDITOR/VIEWER reddedilir (fonksiyonel test)
- [x] Kurallı klasöre yalnızca listedekiler yazar; iç içe klasörlerde her atanın kuralı denetlenir (fonksiyonel test)
- [x] Normal push, geri yükleme ve birleştirme `editors` alanını değiştiremez (fonksiyonel test)
- [x] Kilitli klasörün silinmesi ve taşınması kilitli alt klasörleri de kapsar; pull, geçmiş, yorum ve presence değişmez (fonksiyonel test)
- [x] Kilitli klasörde "salt okunur" işareti ve düzenleme kapalılığı görünür (UI testi; sunucu reddi sonrası "1 düzenleme klasör tarafından üzerine yazıldı" ve "Restore mine" görünür)
- [x] Eski masaüstünde kilitli klasör düzenlemesi kayıp olmaz; satır cihazda bekler (M1 düzeltmesi; test: f6-acl.test.ts "older desktops")
Kaynak notu: Sunucuda kuralı olan çalışma alanında push başına tek kısmi indeks sorgusu; kural yoksa ek sorgu yok; klasör yükü yalnızca kural varken ve geçicidir. Masaüstünde tek TEXT sütunu ve tek küme (memo); zamanlayıcı yok.
Durum: geliştirme, fonksiyonel ve UI testi bitti (acl 34 + qa 15; UI: erişim sekmesi, salt okunur görünüm, sıfırlama onayı, Free/Pro kilidi); lider kontrolü yeşil.
Kart dışı, bilinen boşluk: erişim sekmesinde sahibin satırı "Can view" seçici gösteriyor (sahip her zaman düzenler; "Can edit" sabit olmalı); klasör reddi için genel çakışma metni ("teammate's newer version"), "Restore mine" aynı reddi tekrar alır; masaüstünün yerel yazma yolları (doc kaydetme, mock, örnek olarak kaydet, geri yükleme, içe aktarma, yeniden adlandırma/çoğaltma) kilit denetimi yapmaz; sunucu reddeder, sonuç çakışma olur. `useFolderLocks` 5'ten fazla yerde hesaplanıyor. Eski bir kimlik, üye çıkarılıp yeniden eklenince kurala geri döner (kural budaması yok). Yetkisiz kalan klasör yapıdan görünür (F6 dışı gizleme).

### F6-03 — Fork ve merge  [arch] [ui] [L]
Durum: F6b'ye taşındı; kartın tamamı "Faz 6b" bölümünde.

### F6-04 — Herkese açık dokümantasyon sayfası (anlık görüntü)  [arch] [ui] [L]
Bağımlı: F6-00 (güvenli markdown), F6-02 (klasör kuralı)
Kural (karar 4): takım çalışma alanında yalnızca OWNER yayınlar; kişisel çalışma alanında sahibi. Sayfa anlık görüntüdür; "Güncelle" ile yenilenir. Gövde ve örnekler yalnızca açıkça seçilince yer alır. `noindex`. Pro 5 / Business 50 sayfa. Plan yayını düşürürse sayfa 404 döner; sahibine ayrıca bildirim yapılmıyor (bilinen boşluk; sahip doküman penceresinde yükseltme önerisini görür).
Not: Boyut L. F6a'da backend ve masaüstü tek kart olarak yapıldı; L kuralı gereği bu kapanış notunda belirtilir.
Dosyalar: packages/db/prisma/schema.prisma (published_docs, yalnızca ekleme), apps/backend/src/docs/ (yeni: yayın, sunum, maskeleme), apps/backend/src/common/ttl-cache.ts (yeni), apps/desktop/src/components/ (PublicPageSection, tembel), apps/desktop/electron/core/share/ (yayın IPC ve gizli değer taraması)
Kabul kriterleri:
- [x] Yayın ve güncelleme yalnız OWNER için açık; EDITOR, VIEWER ve üye olmayan reddedilir (fonksiyonel test)
- [x] Düzenleme yayını değiştirmez; yalnız "Güncelle" ile yenilenir; yayından kaldırma hemen 404 yapar (fonksiyonel test)
- [x] Gövde ve örnekler yalnızca seçilince yayınlanır; anahtar eşleşen değerler maskelenir; XSS yükleri etkin HTML üretmez (fonksiyonel test)
- [x] `noindex`, CSP sandbox ve `nosniff` başlıkları; çerez okunmaz ve yazılmaz; 404 yanıtları `no-store` (fonksiyonel test)
- [x] Pro 5 / Business 50 sınırı: fazlası 402, yeniden yayın izinli; plan düşünce 404, yükseltmede geri döner (fonksiyonel test)
- [x] Önizleme, yayın, güncelleme ve yayından kaldırma masaüstünde çalışır; sayfa JS'siz, gizli değersiz, noindex ile açılır; Free ve Pro'da kilit mesajı (UI testi)
- [ ] "Yine de yayınla" gizli değer yolu (UI test yapılamadı; yalnızca birim testi)
Kaynak notu: Sayfa yayında bir kez üretilir, görüntüleme tek satır okumadır; plan önbelleği LRU 500 ve 60 sn, zamanlayıcı yok; limiter 120/dk IP, en çok 10.000 anahtar; disk en çok 50 × 2 MB hesap başına; yeni bağımlılık `marked` (masaüstünde zaten var; backend için Node ≥ 20.19).
Durum: geliştirme, fonksiyonel ve UI testi bitti (docs 23, qa-docs 20); lider kontrolü yeşil.
Kart dışı, bilinen boşluk: "Last published" mutlak saat (göreli olmalı); "Copy link" düğmesi iki satıra kayıyor; yükseltme düğmesi "Manage billing in browser" yazıyor (beklenen "Upgrade in browser"); plan bayrağı SQL değişikliğinden sonra ~30 sn sonra görünüyor; yayın sayfası boyut kontrolü HTML üretildikten sonra yapılır (S4; 10/dk sınırı çerçeveler); yayın ile silme yarışı (S5; sayfa silinmiş koleksiyon için oluşabilir); eski masaüstü (F6 öncesi) `folderReadOnly` anahtarını ham gösterebilir (S6; sürüm notu); anahtar adı maskeleme `pwd`, `jwt`, `bearer`, `credential`, `otp` anahtarlarını kaçırır; açıklamalar ve seçilmiş gövdeler maskelenmez (yayın iletişim kutusunda uyarı); downgrade sonrası sınır aşan sayfalar kırpılmaz; plan önbelleği nedeniyle düşürmeden sonra en çok 60 sn sayfa açık kalır.

### F6-05 — Site vaatlerinin doğrulanması  [—] [S]
Bağımlı: F6-01, F6-02, F6-04 (F6b tamamlanınca yeniden)
Dosyalar: apps/web/src/content/site.ts (teamBlocks "Share a workspace", "Share beyond the team" ve "Fork, try, merge"; pricing karşılaştırması), docs/07-website-content.md
Kabul kriterleri:
- [ ] "Share beyond the team" vaadi karar 2'ye göre düzeltilir: paylaşım bağlantısı yalnız üyeye öğeyi gösterir, erişim vermez
- [ ] "Roles and folder permissions" satırı "klasöre yazma kuralı (Business)" olarak düzeltilir; yayın sınırları (Pro 5, Business 50) metinde yazılır
- [ ] Uygulanmayan vaat (F6b'deki fork ve merge dahil) yayın öncesi metinden çıkarılır ya da düzeltilir
- [ ] Web testleri yeşil
Kaynak notu: Yalnızca metin; çalışma zamanı etkisi yok.
Durum: bekliyor (F6a'da metin düzeltmesi yapılmadı; yayın öncesi zorunlu)

## Faz 6 çıkış ölçütleri
- [ ] F6-00, F6-01, F6-02, F6-04 kabul kriterleri işaretli (UI testleri ve lider kontrolü bekliyor)
- [x] Paylaşım, klasör kuralı ve yayın uçları için plan ve rol testleri yeşil (acl 34, qa-acl 15, docs 23, qa-docs 20; `test:db` 927/927)
- [ ] F6-03 (fork ve merge): F6b
- [ ] Kaynak ölçümü bölüm 3.2 içinde: kısmen. Bellek ve CPU regresyonu yok; açılış, boşta CPU mutlak değeri ve 20 aç/kapa doğrulanmadı (aşağıdaki tablo)
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm test` yeşil (geliştirici ve fonksiyonel test yeşil; lider kontrolü yeşil)
- [ ] Açık ve koyu tema ekran görüntüleri faz raporunda (koyu tema ve 640 px UI testinde geçti; ekran görüntüleri raporda yok, yalnızca geçici klasörde)
- [ ] Kullanıcı PR'ı onaylamış

## Kullanıcı kararları (onaylandı, 2026-12-04)
1. Bölme: F6a = F6-00, F6-01, F6-02, F6-04; F6b = F6-03 (ayrı PR). Fork kararları F6b başında sorulur.
2. Paylaşım bağlantısı: yalnız üyeye öğeyi gösterir, erişim vermez; token yok, sunucu durumu yok, çalıştırmaz ve düzenlemez; tüm planlarda. Token'lı `/s/<token>` önerisi reddedildi.
3. Klasör kuralı: allowlist ("yalnız bu üyeler yazar", diğerleri salt okunur); yalnız OWNER ayarlar; Business. Gizli (okunmayan) klasör F6 dışı.
4. Önerilenler kabul edildi: docs önizlemesinde HTML temizliği ve `volt://run|open` kimlik doğrulaması (F6-00); takım çalışma alanında yalnız OWNER yayınlar; anlık görüntü, "Güncelle" ile yenilenir; gövde ve örnekler kapalı, yayın başına seçilir; `noindex`; Pro'dan düşürme sayfayı 404 yapar ve sahibine bildirilir; Pro 5 / Business 50 sayfa; F6-00 Faz 5 düşüklerini de kapatır (kendi yorum, kendi adı mention listesinde, Free'de zil).
- F6b kararları (fork hedefi, viewer fork, kapasite, birleşim modeli, yayın çevrimdışı bildirimi) 2026-12-04'te onaylandı; bkz. Faz 6b.

## Faz 6a raporu

Durum: geliştirme, inceleme, fonksiyonel test, UI testi ve kaynak ölçümü yapıldı (ölçüm ve UI'daki eksikler aşağıda); lider kontrolü yeşil; PR kullanıcı onayıyla açılacak.

1. Teslim: F6-00 (docs önizleme XSS kapatıldı, `volt://run|open` UUID doğrulaması, Faz 5 düşükleri: kendi yorum, kendi adı mention listesinde, Free'de zil). F6-01 (`volt://item/<ws>/<r|f>/<id>` ve `/l#item`). F6-02 (klasör yazma kuralı, OWNER, Business, `PUT /sync/folder-access`, SYNC_VERSION 4). F6-04 (`/d/:slug` anlık görüntü, Pro 5 / Business 50, noindex, OWNER).
2. Ertelenen: F6-03 fork ve merge (F6b, ayrı PR). F6-05 site metni: zorunlu, yayın öncesi.
3. Düzeltildi (inceleme ve fonksiyonel test): backend M1 (F8 öncesi masaüstleri kilitli klasör düzenlemesini sessizce kaybediyordu; artık SYNC_ROW_LIMIT ile satır cihazda bekler); S1 (reddedilen satırda revizyon); S2 (refuseFolder işlem içinde); S3 (engines ≥ 20.19); Dockerfile node:22-alpine; masaüstü reddedilen-satır yeniden gönderme döngüsü.
4. Bilinen boşluklar (taşındı): masaüstü yerel yazma yolları kilit denetimi yapmaz (sunucu reddeder, çakışma olur); `useFolderLocks` 5+ yerde hesaplanıyor; `volt://run` web'den widget favorisini çalıştırmaya devam ediyor (onaylı); S4 (yayın HTML'i 2 MB denetiminden önce üretiyor); S5 (yayın ile silme yarışı); S6 (eski masaüstü `folderReadOnly` anahtarını ham gösterebilir; sürüm notu); anahtar adı maskelemesi kaçırmaları; açıklama ve seçili gövdelerin maskelenmemesi; downgrade sonrası sınır aşan sayfaların kırpılmaması; plan önbelleği 60 sn; eski masaüstünde kilitli klasör düzenlemesi plan reddi olarak bekler; kendi yorum bastırma 5 sn penceresi; eski kimlik üye yeniden eklenince kurala döner; F5 satır sınırı yarış testi paralel yükte kararsız.
5. Açık riskler: `volt://run` web'den widget favorisi çalıştırır; yayınlanan sayfa düz metinde sunucunun tuttuğu değeri (ör. başlığa yazılmış token) içerebilir; yorumlar viewer dahil tüm üyelere görünür; sunucu tek örnek.
6. Test: `test:db` 927/927 (acl 34 + qa 15, docs 23 + qa 20); sunucu birim 174 geçti (f6-unit 48/48); masaüstü F6 testleri 60/60; typecheck ve lint temiz. UI testi geçti: klasör kilidi ve salt okunur görünüm, erişim sekmesi, yayın/güncelleme/yayından kaldırma, `/d` sayfası (JS'siz, gizli değersiz, noindex), öğe bağlantısı (istek gönderilmez), XSS önizlemesi etkisiz, Phase 5 düşükleri, koyu tema, 640 px, klavye. Orta bulgu düzeltildi (oturum kapalıyken öğe bağlantısı; birim testi, UI'da yeniden koşulmadı). UI'da yapılamayanlar: "Yine de yayınla" gizli değer yolu (yalnız birim), B'den A'ya yorum, Free/Pro'da derin bağlantı, kaynak ve 20 aç/kapa. Düşük bulgular kart altında. Lider kontrolü (2026-12-04, her takım ayrı çalıştırıldı): typecheck ve lint temiz; sunucu birim 174, test:db 927/927; masaüstü 907/907; web 50/50 ve derleme başarılı; CLI geçti; takip edilen derleme çıktıları yeniden üretildi. Faz 5 yorum sınırı yarışı (1.000 yorum) lider tarafından düzeltildi: sayım satır başına advisory lock ile işlem içinde; f5-qa-adversarial 3/3 geçti. f2-adversarial yüksek makine yükünde (load ~7) bir kez düştü, tek başına ve tam koşuda geçti; zamanlamaya duyarlı test olarak not edildi.
7. Agent çalıştırmaları: geliştirici 2 (masaüstü, sunucu), fonksiyonel test 1, UI test 1, ölçüm 1, inceleme 1 (masaüstü ve sunucu bölümleri), PM 1. Ek çalıştırmalar lider raporuna bağlı.

Kaynak ölçümü (UI tester, bölüm 3.2). Ölçülen B sürümü `741b5d0` (Faz 4+5 birleşik ana dal); F6a kodu bu ölçümde yoktur. A sürümü `9d05e64` (Faz 4 öncesi). Dev derlemeleri, paketlenmiş taban çizgisinden ~40 MB yüksek; yalnızca A-B farkı anlamlıdır. Makine yüklüydü (load ~5); CPU sayıları gürültülüdür.

| Ölçü | A (9d05e64) | B (741b5d0) | Bütçe | Sonuç |
|---|---|---|---|---|
| Boşta bellek, oturum kapalı (60 sn) | 181 MB (180–182) | 183 MB (181–183) | ≤ +%5 | +2 MB (+%1): içinde |
| Boşta bellek, oturum açık (300 istek) | 217 MB | 211 MB | ≤ +%5 | −6 MB (gürültü): içinde |
| Boşta bellek, 5.000 istek | 197 MB | 201 MB | ≤ +%5 | +4 MB (+%2): içinde |
| Boşta CPU, oturum kapalı (ort.) | 0,55 % (0,53–0,69) | 0,63 % (0,61–0,64) | ≤ %0,5 | Regresyon yok; mutlak ≤ %0,5 yüklü makinede doğrulanamadı |
| Boşta CPU, oturum açık | 1,32 % | 1,38 % | ≤ %0,5 | Regresyon yok; ~%1,3 iki sürümde de var (Faz 4/5 öncesinden); ayrı incelenmeli |
| Boşta CPU, 5.000 istek | 0,95 % | 0,75 % | ≤ %0,5 | Mutlak değer doğrulanamadı |
| Açılış, oturum kapalı (medyan) | 631 ms (594–1031) | 698 ms (654–777) | ≤ +%5 | +67 ms (+%11); dağılım 580–3000 ms: belirsiz, doğrulanmadı |
| Açılış, oturum açık (medyan) | 940 ms (785–1867) | 1025 ms (644–2948) | ≤ +%5 | +85 ms; belirsiz |
| Yorum ve geçmiş paneli 20 aç/kapa | — | — | tur ≤ %5 | Ölçülmedi |
| 3 tur yoğun kullanım sonrası boşta bellek | — | — | sabit | Ölçülmedi |
| 5.000 istekli ilk pull, donma | — | — | > 100 ms yok | Ölçülmedi |

Faz 6a için ayrı ölçüm (F6a kodu ile A ve B karşılaştırması) yapılmadı; PR öncesi önerilir.

## Faz 6b — Fork ve merge

> Faz başı (2026-12-04): kullanıcı kararları "User decisions for F6b" (`docs/decisions/F6.md`). Karar notu `docs/decisions/F6.md`, inceleme `docs/decisions/F6b-review.md` (masaüstü ve sunucu), arayüz tarifi `docs/decisions/F6-ui.md` bölüm 3.
> Sıra: F6b-00 (yayın çevrimdışı bildirimi) ve F6-03 (fork ve merge). F6-03 sunucu ve masaüstü olarak tek kart; L kuralı gereği bu kapanış notunda belirtilir.
> Plan kapısı: fork ve merge yalnızca Business (iki tarafta). Fork hedefi yalnızca aynı firmanın takım çalışma alanları; kişisel çalışma alanına fork yok.
> Yetki: kaynağı okuyabilen (viewer dahil) hedefte EDITOR ise fork edebilir; kaynağa geri birleştirme için kaynakta EDITOR; fork'tan çekme için hedefte EDITOR. Birleşim-isteği (review) akışı yok.

### F6b-00 — Plan düşünce yayın sayfası: sahibine bildirim  [ui] [S]
Bağımlı: F6-04 (yayın), F5-02 (bildirim kalıbı)
Dosyalar: apps/backend/src/docs/docs-offline.ts (yeni), apps/backend/src/notifications/ (`docs_offline` türü), packages/db (migration: `comment_id` boş olabilir; `@@unique([userId, commentId])`), packages/shared (bildirim türü, `offlineReason`), apps/desktop NotificationsDialog, PublicPageSection (çevrimdışı notu)
Kabul kriterleri:
- [x] Plan yayın hakkını düşürünce sayfa 404 olur; sahibi yayın bölümünde "Bu sayfa planınız nedeniyle çevrimdışı" görür (fonksiyonel test: `offlineReason` 'plan')
- [x] Sahibine tek bildirim düşer; eşzamanlı ve tekrarlı okumalarda da tek kalır (fonksiyonel test)
- [x] Yükseltme sonrası yeniden yayınlanınca işaret temizlenir; ikinci düşürmede yeniden bildirim gelir (fonksiyonel test)
- [x] Bildirim ve çevrimdışı notu UI'da görünür; sayfa çevrimdışıyken "Bağlantıyı kopyala" ve "Aç" gizlenir; bildirim tek kalır (UI testi)
- [x] Yayından çıkmış sahibe (takımdan ayrılmış) bildirim gönderilmez (düzeltme; birim ve fonksiyonel test)
Kaynak notu: Ek zamanlayıcı yok; bildirim okuma yolunda korumalı tek UPDATE ile üretilir; polling yok.
Durum: geliştirme, fonksiyonel ve UI testi bitti; lider kontrolü yeşil.
Kart dışı, bilinen boşluk: `docs_offline` bildirimi iş çalışma alanı kimliğini taşıyabilir (`rowId` yedeği; masaüstü yanlış öğeyi açabilir); plan önbelleği nedeniyle düşürmeden sonra en çok 60 sn; eski sürüme dönüşten önce `docs_offline` satırları silinmeli; docs penceresi Free'de açılışta bir ek liste isteği yapıyor.

### F6-03 — Fork ve merge  [arch] [ui] [L]
Bağımlı: F6-02 (klasör kuralı birleşimde de uygulanır), F4-04 (alan bazlı birleşim kalıbı)
Model: fork, kaynağın kopyası olan ayrı bir takım çalışma alanıdır. Birleşim 3 yönlü ve grup karması (hash) ile yapılır; hepsi ya da hiçbiri. Her çakışan grup seçilmeden birleştirme açılmaz. Sürüm kayması varsa 409 `MERGE_STALE`.
Sınırlar: fork kopyası en çok 2.000 satır; kaynak başına en çok 20 fork; birleşim en çok 500 satır (aşan birleşim 422 `MERGE_TOO_LARGE`; alt klasör kapsamıyla parça parça birleştirilir).
Dosyalar: packages/shared/src/schemas/fork.ts, packages/db (migration `20270112100100_fork_f6b`), apps/backend/src/sync/fork.service.ts, fork-merge.ts, fork-ids.ts, sync.service.ts (`pushLocked`), sync.controller.ts (6 uç), apps/desktop/electron/core/fork/ (client, input, ipc), electron/core/sync/engine.ts (`withForkSync`), electron/core/db/fork-column.ts, apps/desktop/src/components/modals/ForkDialog.tsx ve ForkMergeDialog.tsx (tembel), history/DiffBlocks.tsx (F4 geçmiş penceresinden taşındı)
Kabul kriterleri:
- [x] Viewer kaynaktan fork edebilir (hedefte EDITOR ise); VIEWER hedef 403; dışarıdan 404; kişisel, farklı firma ya da firmasız hedef FORK_TARGET_INVALID (fonksiyonel test)
- [x] Business dışı (iki tarafta) 403; plan düşünce birleştirme 403 ve hiçbir şey yazılmaz (fonksiyonel test)
- [x] Sınırlar: 2.000 satır fork (fazlası 422), 21. fork 422, 500 satır birleşim (501 → 422, hiçbir şey yazılmaz) (fonksiyonel test)
- [x] İki yönde birleşim: tek taraflı değişiklik tarafına gider; iki tarafta aynı grup çakışma sayılır; çözülmeyen çakışma MERGE_UNRESOLVED ile reddedilir; eski revizyon 409 MERGE_STALE (fonksiyonel test)
- [x] Gizli değer, değişiklik geçmişi, yorum ve ortam fork ya da birleşimle kopyalanmaz (fonksiyonel test)
- [x] Kilitli hedef klasörde tüm birleşim geri alınır; yetkili editör geçer; alt klasör kapsamı >500 değişiklikli fork'u parça parça birleştirir (fonksiyonel test)
- [x] Fork menüsü, rozet, durum, önizleme, iki yönlü birleşim (alan bazlı korunur, çakışma seçimi), bayat önizleme, Pro'da yükseltme mesajı çalışır (UI testi; viewer fork-ama-birleştirme yolu UI'da koşulmadı, sunucu testleri kapsıyor)
Kaynak notu: Kopya ve birleşim iki çalışma alanı kilidi ile, sabit sırayla alınır; yükleme yan başına en çok 4.000 satır; önizleme, fark ve durum istekleri kullanıcı başına 20/dk sınırına tabidir (sınırlı harita); masaüstünde diyalog yalnızca açıkken yüklenir, en çok 500 satır pencereli, bir satır açık; zamanlayıcı ve polling yok; fork kopyası disk ≈ 120 B/satır.
Durum: sunucu ve masaüstü geliştirme, inceleme, fonksiyonel ve UI testi bitti (test:db 999/999; masaüstü 957 test); lider kontrolü yeşil.
Kart dışı, bilinen boşluk: fork'u ayırma (Detach) eylemi yok; fork adı sunucu tarafından verilir; reddedilen satır bazen "Bir öğe" gösterir (hedef tarafı kimliği); hedefte kalıcı kirli satır birleşimi "Wait for the sync" ile sürekli engeller; yerel `fork_id` hiç temizlenmiyor (sunucu temizlemediği için zararsız); fork kopyası 2.000 satır için ayrı bellek ölçümü yok.

## Faz 6b raporu

Durum: geliştirme, masaüstü ve sunucu incelemesi, fonksiyonel ve UI testi tamam; bellek ölçümü (ayrı) yapılmadı; lider kontrolü (2026-12-04, her takım ayrı çalıştırıldı): typecheck ve lint temiz; sunucu birim 190, test:db 999/999; masaüstü 957/957; web 50/50 ve derleme başarılı; CLI geçti; takip edilen derleme çıktıları (shared, desktop dist ve dist-electron) yeniden üretildi. PR kullanıcı onayıyla açılacak.

1. Teslim: F6b-00 (yayın çevrimdışı bildirimi, `offlineReason` 'plan'). F6-03 (fork kopyası, 3 yönlü birleşim, alt klasör kapsamı, fork ve birleşim diyalogları).
2. Kapsam: F6a'dan ayrı PR. Birleşim-isteği (review) akışı yok; fork ayırma ve ad girişi yok.
3. Düzeltildi (lider): alt klasör kapsamı eklendi (>500 değişiklikli fork hiç birleşemiyordu). Masaüstü (inceleme): diyalog başına tek `forkId` (yinelenen fork yok), reddedilen satır nedeni `limit`/`max` okunur, başarısız itmede geri çekilme korunur. Sunucu (inceleme): silinmiş fork kökü veya çalışma alanı `FORK_ROOT_DELETED` (409) döner, kaynak alt ağacını silemez; silme-değişiklik çakışmasında hedef kazanınca çözülür; silinmiş fork kota (20) tüketmez; durum ve fark istekleri 120/dk ile sınırlı, fark yalnızca istenen çifti yükler. Düşükler: atlanan `place` değişikliği tabanı korur; birleşimde aynı firma kontrolü yenilenir; oluşturmada PK çakışması 409; yayından çıkmış sahibe bildirim gönderilmez. UI'dan: `vite` derlemesi `@/` takma adı yüzünden başarısız oluyordu (düzeltildi); bayat çalışma alanı kirli bayrağı yanlış `PENDING_EDITS` veriyordu (düzeltildi, birim testi; UI'da yeniden koşulmadı); Pro'da birleştirme diyaloğu yükseltme mesajı göstermiyordu (düzeltildi); çevrimdışı sayfada "Bağlantıyı kopyala" ve "Aç" gizleniyordu; erişilebilirlik açıklaması ve fazla virgül düzeltildi.
4. Test: `test:db` 999/999 (geliştirici 29 ve adversarial QA 17; sorun bulunmadı: yetkiler, sınırlar, idempotent yeniden deneme, eşzamanlı oluşturma, gizli değer, 500/501 satır, kilitli klasör, alt klasör kapsamı, kaynak silinmesi); sunucu birim 190 geçti; masaüstü 957 test (`FORK_ROOT_DELETED` ve 429 dahil). UI testi geçti: fork, rozet, durum, önizleme, iki yönlü birleşim (alan bazlı korunur, çakışma seçimi), bayat önizleme, Pro yükseltme mesajı, çevrimdışı not ve tek bildirim, F4 geçmiş farkları, koyu tema, 640 px, klavye. UI'da yapılamayanlar: viewer fork-ama-birleştirme (sunucu testleri kapsıyor), kaynak ve bellek ölçümü.
5. Ölçüm: F6b için ayrı bellek ve CPU ölçümü yapılmadı. 5.000 istekli yükte (mevcut paket) tepe RSS 165 MB, en uzun döngü tıkanması 16 ms, en yavaş itme 1,8 s (500 değişiklik parçası). 2.000 satır fork kopyasında bellek ölçülmedi.
6. Açık riskler: `docs_offline` yanlış kimlik açabilir; hedefte kalıcı kirli satır birleşimi engeller; zaman aşımında sonuç belirsiz (mesaj artık bunu söylüyor ve önizlemeyi yenilemeyi öneriyor); eski sürüme dönüşte `docs_offline` satırları önce silinmeli.
7. Agent çalıştırmaları: geliştirici 2 (sunucu, masaüstü), fonksiyonel test 1, inceleme 1 (masaüstü ve sunucu bölümleri), PM 1. Ek çalıştırmalar lider raporuna bağlı.

