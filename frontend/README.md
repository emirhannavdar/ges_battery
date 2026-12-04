# Helio GES Simülasyon

Node.js 20.9 veya üzeri gerekir. FastAPI'yi mevcut yönteminizle ayrı başlatın.

```powershell
cd frontend
Copy-Item .env.example .env.local
npm.cmd ci
npm.cmd run dev
```

Tarayıcıda http://localhost:3000 adresini açın. `BACKEND_URL` sunucu tarafında kullanılır ve FastAPI'nin gerçek adresi olmalıdır. Örnekteki `127.0.0.1:8071`, yerel varsayılan kabulüdür. HTTPS sonlandıran ters vekil arkasında `FRONTEND_ORIGIN` değişkenine kullanıcının gördüğü HTTPS kökenini yazın. `SESSION_COOKIE_SECURE=true`, Secure çerez işaretini ayrıca zorunlu kılar.

| Panel | İşlemler |
| --- | --- |
| Hesap ayarları | Profil, konum ve parola güncelleme. Yöneticiler yeni hesap oluşturabilir. |
| Yeni simülasyon | Konuma göre saatlik hava verisi kontrolü ve günlük simülasyon. |
| Geçmiş ve karşılaştırma | Kayıt listesi, saatlik sonuçlar, karşılaştırma ve CSV. |
| Adımlı simülasyon | Oturum oluşturma, açma, başlatma, zaman adımı, sıfırlama, invertör verisi ve arıza işlemleri. |
| Hava verisi | Tahmin aktarımı, eksik saat kontrolü, geçmiş kayıtları tamamlama ve yöneticiye özel ayrıntılı hava verisi. |
| EPİAŞ fiyatları | Operatör ve yönetici için PTF aktarımı. Yöneticiler için PTF geçmişi, günlük özet, KPTF ve TGT. |
| Servis durumu | PostgreSQL ve Redis bağlantılarının hazır olup olmadığını gösterir. |

Giriş ekranındaki **Yeni hesap oluştur** bağlantısı herkes için açıktır. Bu formdan açılan hesaplar görüntüleyici rolü alır.

Parola değişikliğinde mevcut parola doğrulanır ve oturum iptal edilir. İlk yönetici hesabını ve konum şemasını kök README’deki kurulum adımlarıyla oluşturun.

Access token yalnızca tarayıcıdaki JavaScript modülünün belleğinde tutulur. Tarayıcı Next.js'e, Next.js de FastAPI'ye bu token'ı `Authorization: Bearer …` başlığında gönderir. Access token çereze, localStorage'a veya sessionStorage'a yazılmaz. Refresh token HttpOnly ve SameSite=Lax çerezde tutulur, süresi JWT içindeki `exp` değerinden belirlenir. Next.js refresh token'ı FastAPI'ye `X-Refresh-Token` başlığında iletir.

Sayfa yenilenince bellek sıfırlanır. İstemci oturum katmanı `POST /api/session/refresh` ile yeni access token alır ve `GET /api/session/user` üzerinden kullanıcıyı doğruladıktan sonra çalışma alanını açar. Korumalı veriler API'nin Bearer doğrulamasıyla korunur. Normal istek 401 döndürürse istemci token'ı yenileyip isteği bir kez tekrarlar. Eşzamanlı istekler tek yenilemeyi bekler. 403 yetki hatası yenileme başlatmaz. Geçici bağlantı ve servis hatalarında refresh çerezi korunur. Refresh token geçersizse veya süresi dolmuşsa yeniden giriş gerekir. Çıkışta bellek token'ı ve refresh çerezi temizlenir.

Bu güncellemeden sonra bir kez yeniden giriş yapın. Önceki access çerezi giriş, yenileme veya çıkış sırasında silinir. `npm.cmd start` kullanıyorsanız önce `npm.cmd run build` çalıştırıp Next.js sürecini yeniden başlatın.

Liste ve karşılaştırmanın eksik alanları kayıt detayından tamamlanır. Kayıt detayı, veritabanında saklanan saatlik kullanılabilir güç, kısılan güç ve kısılan enerji alanlarını döndürür. Böylece bu grafikler sayfa yeniden açıldığında da görüntülenir. Eski kayıtlarda alanlar boşsa arayüz veri durumunu belirtir.

Sonuç sayfasındaki CSV indirme, saatlik ölçümleri dışa aktarır. Yeni simülasyon formu, girilen parametrelerden toplam AC/DC kapasiteyi ve DC/AC oranını gösterir. Grafikler ve ölçümler kaydedilen simülasyona aittir.

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd run start
```

Üretim derlemesinden sonra `node test/smoke.mjs` ile geçici bir API test sunucusuna karşı Chrome'da akışları kontrol edebilirsiniz. Gerekirse `CHROME_PATH` ile Chrome konumunu ayarlayın. Test gerçek FastAPI veya PostgreSQL bağlantısı kullanmaz.

