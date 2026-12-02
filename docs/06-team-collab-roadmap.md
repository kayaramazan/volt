# Takım Özellikleri — Yol Haritası ve Agent İş Akışı

> Kaynak: 2026-12-01 tarihli kod incelemesi (backend `team/`, `sync/`, `workspace/`; masaüstü `sync/engine.ts`, `TeamsModal.tsx`).
> İlerleme durumu: `docs/06-team-collab-progress.md` (PM agent'ı günceller).

## 1. Hedef ve ilkeler

**Ürün hedefi:** Kullanıcıya hızlı, kullanımı kolay ve sistemi yormayan bir program. Her görev üç soruyla ölçülür:

- **Kaynak:** CPU ve RAM tüketimini artırıyor mu? Bütçe ve kurallar bölüm 3'te; bütçeyi aşan iş tamamlanmış sayılmaz.
- **Hız:** Açılışı, istek göndermeyi veya yazmayı yavaşlatıyor mu?
- **Kolaylık:** Yeni ekran açmadan, mevcut bileşenlerle ve en az tıklamayla çözülüyor mu?

## 2. Agent rolleri

Tanımlar `.claude/agents/` altında. Model seçimi maliyete göre yapıldı.

| Agent | Model | Ne yapar | Ne yapmaz |
|---|---|---|---|
| `volt-pm` | haiku | Fazı görev kartlarına böler (her karta kaynak notu ekler), ilerleme dosyasını günceller, faz raporuna kaynak ölçümlerini koyar | Kod okumaz/yazmaz, tasarım kararı vermez |
| `volt-architect` | opus | Şema, senkronizasyon ve güvenlik kararlarını kısa bir karar notuna bağlar; her kararın CPU/RAM etkisini yazar; riskli diff'i inceler | Uygulama kodu yazmaz |
| `volt-uiux` | sonnet | Arayüz tarifi yazar; uzun listelerde sanallaştırma, panellerde tembel yükleme, gereksiz yeniden çizimden kaçınma burada belirlenir | Kod yazmaz, yeni tasarım dili icat etmez |
| `volt-developer` | sonnet (senkronizasyon motoru ve güvenlik görevlerinde opus) | Kodu ve birim testlerini yazar; bölüm 3'teki kurallara uyar | Kapsam dışı yeniden düzenleme yapmaz |
| `volt-tester-func` | sonnet | Kabul kriterlerini otomatik testle doğrular; büyük veriyle senkronizasyon yük testini çalıştırır | Uygulama kodunu düzeltmez, hata raporlar |
| `volt-tester-ui` | sonnet | Uygulamayı CDP üzerinden sürer, arayüz tarifini doğrular; **kaynak ölçümünü (bölüm 3.3) yapar** ve başlangıç ölçüsüyle karşılaştırır | Uygulama kodunu düzeltmez |

Orkestrasyon ana oturumdadır (Claude Code). Agent'lar birbirini çağırmaz.

## 3. Uygulama kaynak yönetimi (CPU ve RAM)

### 3.1 Başlangıç ölçüsü (2026-12-01, kurulu sürüm, `apps/desktop/test-ui/measure.ts`, ayrıntı: `docs/perf-baseline.json`)

| Senaryo | Bellek (physical footprint) | Not |
|---|---|---|
| Temiz açılış, boş veri | ≈ 140–150 MB | Bütçe bu senaryoya göre ölçülür |
| Temiz açılış, 5.000 istek | ≈ 153 MB | |
| Gerçek veri kopyası (857 istek, 130 klasör) | ≈ 287 MB | Kenar çubuğu DOM'u ve veri; geçmiş tablosunun etkisi yok |
| Kullanıcının uzun süre açık kalan uygulaması | ≈ 578 MB | Fark çoğunlukla önbellekteki yanıt gövdeleri ve GPU katmanları |
| 3 tur yoğun kullanım (büyük yanıtlar) sonrası boşta | ≈ 1.330 MB | Arayüz belleği her turda artıyor (351 → 736 → 1.008 MB); sınır yok |

Boşta zamanla büyüme yok; büyüme kullanımla oluşuyor. Boşta CPU ölçümü (CPU zamanı farkı) diğer ölçümlerle eşzamanlı yapıldığı için sessiz bir ortamda tekrarlanacak.

### 3.2 Bütçe

Her faz sonunda, aynı senaryoda başlangıç ölçüsüne göre:

| Ölçü | Sınır |
|---|---|
| Boşta toplam bellek | En fazla +%5 (≈ +30 MB). Hedef: hiç artmamak. |
| Boşta CPU (60 sn ortalama) | ≤ %0,5; boştayken uyanan yeni zamanlayıcı yok |
| Oturum kapalıyken | Takım kodu hiç çalışmaz: SSE bağlantısı, zamanlayıcı, ek bellek yok |
| Yoğun kullanım sonrası boşta bellek | 3 kullanım turu sonunda sabitlenmeli (tur başına artış ≤ %5) |
| 5.000 istekli workspace'te ilk senkronizasyon | Arayüzde 100 ms'yi aşan donma yok; tepe bellek ölçülür ve faz raporuna yazılır |
| Açılış süresi (ilk pencere görünene kadar) | Faz 0 ölçüsüne göre en fazla +%5 |

Bütçeyi aşan görev bitti sayılmaz; developer'a geri döner. Aşım bilinçli bir tercihse mimar gerekçeyi yazar ve kullanıcı onaylar.

### 3.3 Kurallar

1. **Kullanılmayan özellik sıfır maliyet.** Takım, yorum, geçmiş, presence gibi modüller yalnızca kullanıcı onlara ihtiyaç duyduğunda yüklenir (dinamik import, tembel panel). Oturum kapalıysa senkronizasyon kodu başlamaz.
2. **Yeni polling yok.** Gerçek zamanlı her şey mevcut SSE akışına ek olay türü olarak eklenir. Yeni zamanlayıcı gerekiyorsa uygulama arka plandayken veya pencere gizliyken durur.
3. **Ağır iş ana süreçte ve parça parça.** Büyük JSON ayrıştırma, toplu DB yazımı ve birleştirme ana süreçte, işlemlerle (transaction) ve parçalara bölünerek yapılır; renderer'a yalnızca ekranda gerekeni gönderilir.
4. **Renderer'a az veri.** Listeler sayfalı veya sanallaştırılmış; geçmiş, yorum, değişiklik kaydı gibi büyüyen veriler hiçbir zaman tamamı belleğe alınarak gösterilmez.
5. **Sınırlı önbellek.** Her önbellek ve bellek içi yapı için üst sınır ve temizleme kuralı yazılır (ör. TanStack Query `gcTime`, değişiklik kaydında saklama süresi).
6. **Olay dinleyicileri ve akışlar temizlenir.** Workspace değişince, çıkış yapınca veya panel kapanınca SSE, dinleyici ve zamanlayıcılar kapatılır; UI tester sızıntıyı tekrarlanan aç/kapa ile ölçer.
7. **Yeni bağımlılık gerekçeli.** Yeni npm paketi eklenmeden önce boyutu ve alternatifi karar notuna yazılır; mümkünse mevcut kütüphaneler kullanılır.
8. **Disk de kaynak.** Sunucu ve yerel tablolar için saklama süresi ve boyut sınırı tanımlanır (değişiklik kaydı, bildirimler).

### 3.4 Agent'larla çalışma düzeni

- Görev kartındaki etiketler kimin çalışacağını belirler: `arch` yoksa mimar, `ui` yoksa UI/UX ve UI tester çalışmaz.
- Mimar ve UI/UX görev başına değil, faz başına bir kez çalışır.
- Hata döngüsü en fazla 2 tur; sonra mimar bakar ya da kullanıcıya sorulur.
- İki tester paralel çalışır. Aynı dosyalara dokunan developer görevleri sırayla yapılır.
- Derleme, kurulum ve tam kaynak ölçümü faz başına bir kez yapılır.
- UI tester'ın betikleri `apps/desktop/test-ui/` altında tutulur ve sonraki fazlarda genişletilir.

## 4. Faz içi iş akışı

```
Faz başlangıcı
  1. PM         → fazı görev kartlarına böler (etiket, boyut, kabul kriteri, dosya listesi)
  2. Mimar      → `arch` etiketli görevler için tek karar notu          (yoksa atlanır)
  3. UI/UX      → `ui` etiketli görevler için tek arayüz tarifi         (yoksa atlanır)
  ── Kullanıcı onayı: karar notu + arayüz tarifi ──

Her görev için (bağımlılık sırasıyla)
  4. Developer  → kod + birim test; typecheck, lint, test yeşil
  5. Tester'lar → fonksiyonel (her zaman) ‖ UI (yalnızca `ui`)           paralel
  6. Hata varsa → developer düzeltir, ilgili tester tekrar bakar          en fazla 2 tur

Faz sonu
  7. Mimar      → yalnızca `arch` görevlerinin diff'ini inceler          (yoksa atlanır)
  8. PM         → ilerleme dosyasını ve faz raporunu yazar
  ── Kullanıcı onayı: PR, derleme, kurulum ──
```

**Görev kartı biçimi** (PM üretir, ilerleme dosyasında durur):

```
### F1-02 — Viewer için salt okunur mod            [ui] [M]
Bağımlı: F1-01
Dosyalar: apps/desktop/electron/ipc/handlers.ts, src/pages/Workspace.tsx, ...
Kabul kriterleri:
- [ ] ...
Durum: bekliyor | geliştirme | test | bitti
```

## 5. Fazlar

Boyutlar: S ≈ tek developer çalıştırması, M ≈ 2–3, L ≈ ayrı alt görevlere bölünmeli.

### Faz 0 — Hazırlık (S)

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| F0-01 | İki istemcili senkronizasyon testini tek komutla çalışır hale getirmek (`apps/backend/test/sync.test.ts` üzerine) | — | S |
| F0-02 | UI tester için temel CDP betiği: uygulamayı geçici veri klasörüyle açar, giriş yapar, Teams ekranının görüntüsünü alır | — | S |
| F0-03 | Kaynak ölçüm betiği (`apps/desktop/test-ui/measure.ts`): süreç bazında bellek, 60 sn boşta CPU, açılış süresi; oturum kapalı, oturum açık, 5.000 istekli workspace senaryoları. Sonuç JSON olarak kaydedilir ve öncekiyle karşılaştırılır | — | S |
| F0-04 | Mevcut durumda büyük workspace ile senkronizasyonun donma ve tepe bellek ölçümü (iyileştirme değil, sadece ölçüm) | — | S |

Çıkış: tüm betikler yeşil; başlangıç ölçüleri `docs/perf-baseline.json` dosyasında. Mimar ve UI/UX çalışmaz.

### Faz 0.5 — Performans (Faz 0 ölçümlerinden doğdu)

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| P-01 | Büyük push'ların parçalanması: istemci değişiklikleri sunucu sınırına uygun parçalarla gönderir; backend gövde sınırı buna göre ayarlanır; kalıcı hatada sonsuz yeniden deneme yerine geri çekilme (backoff) ve kullanıcıya görünür hata | arch | M |
| P-02 | Yanıt önbelleğine üst sınır: görünmeyen sekmelerin yanıt gövdeleri bellekten atılır, sekmeye dönülünce gerektiğinde yeniden yüklenir | arch, ui | M |
| P-03 | Tek gövde, tek kopya: base64 → metin → biçimlendirilmiş metin → editör zincirindeki kopyaların azaltılması; çok büyük yanıtlarda tam biçimlendirme ve sözdizimi vurgusu kapalı (kullanıcı isterse açar) | arch, ui | M |
| P-04 | Geçmişte saklanan yanıt gövdesine boyut sınırı ve ana süreçteki ek kopyanın kaldırılması | arch | S |
| P-05 | Pencere (modal) arka plan efektinin GPU maliyetinin düşürülmesi | ui | S |
| P-06 | Boşta CPU: arayüz süreci boştayken %0,4–0,75, büyük workspace'te GPU %0,65 harcıyor; nedenin bulunup giderilmesi (animasyon, zamanlayıcı, gereksiz yeniden çizim) | — | S |

Çıkış: Faz 0'daki 3 turluk kullanım senaryosunda boşta bellek sabitlenir (tur başına artış ≤ %5); 5.000 istekli workspace push edilir ve ölçülür; boşta CPU bütçe içinde.

### Faz 1 — Güvenlik ve yetki (öncelik: en yüksek)

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| F1-01 | Backend: VIEWER için yazmayı engellemek. `sync/push`, çakışma geri yükleme, workspace yeniden adlandırma/silme `assertEditor` ile korunur | arch | S |
| F1-02 | Masaüstü: workspace listesinde rol bilgisi; viewer için salt okunur mod (düzenleme kapalı, yerel değişiklik oluşmaz, "salt okunur" işareti) | ui | M |
| F1-03 | Davet kodunu davet edilen e-postaya bağlamak (büyük/küçük harf duyarsız) ve anlaşılır hata mesajı | ui | S |
| F1-04 | Gizli değişkenler sunucuya gitmez: değer anahtar zincirinde kalır, senkronize satırda boş gider; takım arkadaşı "değer gir" uyarısı görür | arch, ui | M |
| F1-05 | Sunucuda hâlihazırda açık metin duran gizli değerlerin temizlenmesi (migration + geri dönüş planı) | arch | S |

Mimarın karar vereceği: gizli değişken modeli (yalnızca `secretRef` mi, Postman'daki paylaşılan/kişisel değer ayrımı mı), F1-05'in mevcut kullanıcıları bozmadan nasıl yapılacağı.
Çıkış: viewer hesabıyla push 403 döner; iki istemcili testte gizli değer Postgres'te görünmez; viewer arayüzde hiçbir şeyi değiştiremez.

### Faz 2 — Takım yönetimi arayüzü

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| F2-01 | Üye paneli: rol değiştirme, üye çıkarma, takımdan ayrılma (backend hazır) | ui | M |
| F2-02 | Sahipliği devretme ve takımı silme (onay adımıyla) | ui | S |
| F2-03 | Kişisel workspace'i takıma taşıma; takım workspace'i oluştururken takım seçimi | ui | S |
| F2-04 | E-posta altyapısı ve davet e-postası (`volt://invite/<kod>` bağlantısıyla) | arch, ui | M |
| F2-05 | Şifremi unuttum ve e-posta doğrulama | arch, ui | M |

Kullanıcı kararı gerekir: e-posta sağlayıcısı (F2-04 başlamadan).
Çıkış: Teams ekranından çıkmadan tüm üye işlemleri yapılır; davet e-postası gelir ve bağlantı uygulamayı açar.

### Faz 3 — Senkronizasyon kapsamı

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| F3-01 | Global değişkenlerin workspace bazında senkronizasyonu | arch | M |
| F3-02 | Chain board'ların localStorage'dan SQLite'a taşınması ve senkronizasyonu (mevcut board'lar kaybolmadan) | arch, ui | L |
| F3-03 | Mock server tanımlarının senkronizasyonu (çalışma durumu yerel kalır) | arch | M |

Mimarın karar vereceği: yeni tablolar için ortak senkronizasyon kalıbı (her tür için ayrı kod yerine tek genel yol), chain board'da eşzamanlı düzenleme çakışması.
Kaynak notu: chain board'lar sürükleme sırasında her harekette değil, bırakınca ve debounce ile yazılır; senkronizasyon yalnızca değişen satırı gönderir.
Çıkış: iki istemcili testte üç veri türü de karşı tarafa ulaşır; mevcut yerel veriler taşınır.

### Faz 4 — Değişiklik geçmişi

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| F4-01 | Sunucuda satır bazında değişiklik kaydı (kim, ne zaman, önceki durum); saklama süresi sınırlı | arch | M |
| F4-02 | İstek ve klasörde "son düzenleyen" bilgisi ve geçmiş paneli | ui | M |
| F4-03 | Geçmişten sürüm geri yükleme (mevcut çakışma geri yükleme yolu genelleştirilir) | ui | S |
| F4-04 | İstekler için alan bazında birleştirme (iki kişi farklı alanları değiştirdiyse ikisi de korunur) | arch | L |

Çıkış: bir isteğin son 30 günlük değişiklikleri görülür ve geri alınır; farklı alan düzenlemeleri birbirini ezmez.
Kaynak notu: geçmiş yerelde tutulmaz, panel açılınca sayfalı olarak sunucudan istenir; satırın tamamı yerine yalnızca değişen alanlar saklanır.

### Faz 5 — İşbirliği

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| F5-01 | İstek ve klasöre yorum, @mention | arch, ui | L |
| F5-02 | Uygulama içi bildirimler (davet, mention, yorum) | ui | M |
| F5-03 | Presence: aynı isteği kimin açtığı (mevcut SSE akışı üzerinden, ek bağlantı yok) | arch, ui | M |

Kaynak notu: presence yalnızca sekme değişince gönderilir (heartbeat yok, bağlantı kopması sunucuda algılanır); pencere gizliyken presence ve bildirim güncellemeleri işlenmez, toplu olarak sonra uygulanır. Yorumlar panel açılınca yüklenir.

### Faz 6 — Paylaşım

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| F6-01 | İstek/klasör için `volt://` paylaşım bağlantısı | ui | S |
| F6-02 | Klasör bazında yetki (bir klasörde salt okunur) | arch, ui | L |
| F6-03 | Fork ve merge | arch, ui | L |
| F6-04 | Dokümantasyonu salt okunur web sayfası olarak yayınlama | arch, ui | L |

### Faz 7 — Kurumsal (talep olursa)

SSO (önce OIDC), SCIM, alan adı kısıtlaması. Müşteri talebi gelmeden başlanmaz.

### Faz 8 — Firma hesabı, faturalama ve plan kısıtları

Bugünkü durum: tek kiracı birimi takım. Abonelik (Free/Pro, Stripe) takıma bağlı; üye ve workspace sayısı sınırı yalnızca davet ve workspace oluşturma yollarında denetleniyor. Takımların üstünde firma yok, bireysel kullanıcının aboneliği yok.

Hedef: bir firma hesabı açılır, firma yöneticisi üyeleri ve takımları yönetir, faturayı tek yerden öder. Bireysel müşteri firmasız kullanmaya devam eder. Her hesabın yapabildikleri planına göre sınırlanır ve sınırlar sunucuda, tek yerden denetlenir.

| # | Görev | Etiket | Boyut |
|---|---|---|---|
| F8-01 | Firma modeli: takımların üstünde firma, firma rolleri (sahip, yönetici, üye); bir kullanıcı en fazla bir firmaya üye olur; mevcut her takım kendi firmasına taşınır (yalnızca ekleme yapan migration, veri kaybı yok; bugün birden fazla takımda olan kullanıcılar için geçiş kuralı) | arch | L |
| F8-02 | Fatura hesabı: abonelik takımdan firmaya taşınır; bireysel kullanıcı için kişisel abonelik. Tek "hesap" kavramı: sahibi ya bir kullanıcı ya bir firma. Aylık ve yıllık dönem, firma planında koltuk başına ücret, 7 günlük deneme | arch | L |
| F8-03 | Plan kısıtlarının tek merkezden denetimi: plan başına sınır tablosu (üye, takım, workspace, senkronizasyon sınırları, geçmiş saklama süresi vb.) ve tüm yazma yollarında (senkronizasyon push'u dahil) sunucu tarafı kontrol; her sınır için test | arch | L |
| F8-04 | Plan düşünce ya da ödeme kesilince davranış: sınırı aşan hesap salt okunur olur, veri silinmez, ek süre tanınır; abonelik durumu (gecikmiş, iptal) plan hesabına doğru yansır | arch | M |
| F8-05 | Firma yönetim ekranı: üyeler, roller, takımlar, davetler; üyeyi firmadan (tüm takımlardan) çıkarma; sahipliği devretme | ui | M |
| F8-06 | Fatura ekranı: plan, kullanım ve sınırlar, plan yükseltme/düşürme, ödeme yöntemi ve faturalar (Stripe portalı) | ui | M |
| F8-07 | İstemcide sınır görünürlüğü: sınıra yaklaşınca ve aşınca anlaşılır mesaj ve yükseltme yönlendirmesi; viewer'a ve yetkisi olmayana fatura işlemleri görünmez | ui | S |
| F8-08 | Denetim kaydının firma düzeyine taşınması (üye, rol, plan ve fatura işlemleri) | arch | S |

Mimarın karar vereceği: firma ile takım ilişkisi ve yetki devralma (firma yöneticisi tüm takımları görür mü), bireysel kullanıcıdan firmaya geçişte kişisel workspace'lerin durumu, sınırların senkronizasyon protokolünde nasıl bildirileceği (mevcut `SYNC_ROW_LIMIT` yolu genelleştirilir), webhook gecikmesinde hangi durumun geçerli sayılacağı, "tek firma" kuralının davet kabulünde ve firma oluşturmada nasıl zorlanacağı (zaten bir firmada olan kullanıcıya davet), koltuk sayımı (bekleyen davetler koltuk tutar mı).
Kullanıcı kararları (2026-12-02):
- Faturalama aylık ve yıllık; firma planlarında koltuk başına fiyat.
- Deneme süresi 7 gün.
- Bir kullanıcı en fazla bir firmaya üye olabilir (kişisel hesabı ayrıca durur).
- Plan adları, sınır değerleri ve fiyatlar aşağıdaki tabloda geçicidir; fiyatları kullanıcı belirler.

Geçici plan tablosu (değerler yer tutucudur; F8-03'te tek bir sınır tablosuna girilir, kodun başka yerine yazılmaz):

| Sınır | Free (bireysel) | Pro (bireysel) | Business (firma, koltuk başına) |
|---|---|---|---|
| Fiyat, aylık | 0 | belirlenecek | belirlenecek / koltuk |
| Fiyat, yıllık | 0 | belirlenecek | belirlenecek / koltuk |
| Deneme | — | 7 gün | 7 gün |
| Koltuk (üye) | 1 | 1 | satın alınan koltuk kadar |
| Takım | — | — | 10 |
| Workspace | 3 | 20 | 100 |
| Workspace başına istek | 500 | 5.000 | 20.000 |
| Workspace başına chain board | 10 | 200 | 200 |
| Koleksiyon başına mock | 20 | 100 | 100 |
| Bulut senkronizasyonu | var | var | var |
| Paylaşılan (takım) workspace | yok | yok | var |
| Değişiklik geçmişi saklama (Faz 4) | 7 gün | 30 gün | 90 gün |
| Denetim kaydı | yok | yok | var |

Kullanıcı kararı gerekir (faz başlamadan): fiyatlar; tablodaki sınır değerlerinin onayı; plan düşünce ya da ödeme kesilince salt okunura geçmeden önce tanınacak ek süre (geçici: 14 gün); koltuk sayısı dönem ortasında artınca ücretin orantılı kesilip kesilmeyeceği; mevcut Free/Pro takımların hangi plana taşınacağı.
Kaynak notu: plan ve kullanım bilgisi mevcut oturum ve senkronizasyon yanıtlarıyla gelir, bunun için yeni polling ya da zamanlayıcı eklenmez; sınır denetimi sunucuda yapılır, istemci yalnızca gösterir.
Çıkış: firma açılır, yönetici üye ekleyip çıkarır ve planı uygulama içinden değiştirir; bireysel kullanıcı firmasız çalışır; her plan sınırı için "sınırda izin verilir, bir fazlası reddedilir" testi yeşil; plan düşürme ve ödeme kesilmesi senaryolarında veri kaybı yok.

## 6. Faz sırası ve bağımlılıklar

```
F0 → F0.5 → F1 → F2 → F3 → F4 → F5 → F6 → (F7)
          F8 (firma ve plan kısıtları) → F7; F4–F6'dan bağımsız
          F8-03 (sınır tablosu) ← F4-01 saklama süresi, F3 senkronizasyon sınırları
          F2-04 (e-posta) → F2-05, F5-02
          F3 ortak senkronizasyon kalıbı → F4-01, F5-01
          F1-02 (rol bilgisi istemcide) → F2-01, F6-02
```

F1 bitmeden başka faza geçilmez. F2 ve F3 birbirinden bağımsızdır; istenirse yer değiştirebilir. F8, F4–F6'yı beklemez; ücretli müşteri alımı öncelikliyse F4'ün önüne alınabilir. F7 (SSO, SCIM, alan adı) firma modeline bağlıdır, F8'den sonra gelir.

## 7. Her fazın bitiş tanımı

- Tüm görev kartlarında kabul kriterleri işaretli.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` yeşil.
- Senkronizasyona dokunan fazlarda iki istemcili test yeşil.
- Arayüz içeren fazlarda açık ve koyu tema ekran görüntüleri faz raporunda.
- Kaynak ölçüm betiği çalıştırılmış, sonuçlar bölüm 3.2'deki bütçe içinde ve faz raporunda tablo olarak var (bellek, boşta CPU, açılış süresi, büyük workspace senkronizasyonu).
- Kullanıcı PR'ı onaylamış.
