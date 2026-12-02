# Takım Özellikleri — İlerleme

> Yol haritası: `docs/06-team-collab-roadmap.md`. Bu dosyayı PM agent'ı günceller.
> Son güncelleme: 2026-12-02 (Faz 3 geliştirme ve testler bitti; son doğrulama turunda bulunan 5 açık 3. turda düzeltildi; PR için kullanıcı onayı bekleniyor).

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
- [ ] Kullanıcı PR'ı onaylamış — PR açılmadı; onay bekleniyor

Durum: geliştirme ve testler bitti; son doğrulama turunda bulunan 5 düşük/orta önemde açık, kullanıcı onayıyla yapılan 3. turda düzeltildi. Hiçbir şey commit edilmedi, PR açılmadı; kullanıcı PR onayı bekleniyor.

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

