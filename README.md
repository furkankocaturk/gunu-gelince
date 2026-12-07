# Günü Gelince

Ödemeleri, abonelikleri ve kredi kartı tarihlerini varsayılan AMOLED koyu temada takip et. Bekleyen ve ödenen tutarları gör, ödeme geçmişini sakla ve yaklaşan vadeleri kullandığın takvime aktar.

![Günü Gelince örnek ödeme takvimi](docs/onizleme.png)

## Başlat

Node.js 20 veya üstü gerekir. Uygulamanın paket bağımlılığı yoktur. Windows’ta **Gunu-Gelince.cmd** dosyasını çift tıkla. Abonelik ekranı varsayılan tarayıcıda açılır. Uygulamayı durdurmak için açılan komut penceresini kapat.

Komut satırından başlatmak için aşağıdaki komutu çalıştır.

```sh
npm run dev
```

[http://127.0.0.1:4173](http://127.0.0.1:4173) adresinde aç. Örnek defterle deneyebilir veya **Kendi defterime geç** ile boş deftere başlayabilirsin.

## Kullanım

- **Yeni kayıt** ile ödeme, abonelik veya kredi kartı ekle. Kart için son ödeme ve isteğe bağlı hesap kesim tarihini gir. Kart tarihleri aylık tekrar eder ve tutarı boş bırakabilirsin. İlk takip tarihi, tekrarın hangi günde başlayacağını belirler. Örneğin 31 Ocak’ta başlayan aylık ödeme şubatın son gününe, martta yeniden ayın 31’ine gelir.
- **Abonelikler** bölümünde etkin abonelik sayısını, önümüzdeki 30 gün ile 12 ayın bekleyen tutarlarını ve 30 günlük yenileme listesini gör. Tutarlar bugünden itibaren hesaplanır. Duraklatılmış abonelikler ile ödenmiş vadeler toplamlara girmez.
- **Takvim** bölümünde bir güne tıklayarak o günün ödemelerini süz. Geçen vade, ödeme işaretlenene kadar gecikmiş görünür.
- **Ödendi işaretle** ile tutarı ve işlem gününü geçmişe kaydet. Önceki ödeme tutarları, abonelik tutarını sonradan düzenlediğinde değişmez.
- **Veri ve yedekleme** bölümünden JSON yedeği al veya geri yükle. Takvim aktarımı sonraki 12 ayın ödenmemiş vadeleri için ICS dosyası oluşturur. Takvim uygulaması dosyadaki uyarıları destekliyorsa, her vadeden bir gün önce hatırlatma verir. Tarihler değiştiğinde eski aktarımı takvim uygulamandan kaldırıp yeni dosyayı içe aktar.
- Kayıtlar yalnızca kullandığın tarayıcının site verisinde saklanır. İki cihaz arasında aktarmak veya tarayıcı verileri silindiğinde geri dönmek için JSON yedeği kullan. Kişisel defter Türk lirası ile çalışır. Ödemeler elle işaretlenir.

## Test et ve yayıma hazırla

```sh
npm test
npm run build
node serve.mjs --dist
```

Statik yayın için `dist/` içeriğini kullan. GitHub Pages için bu içeriği Pages’in yayın kaynağına yükle. Alt dizinlerde çalışması için uygulama göreli dosya yolları kullanır. Proje kaynağını GitHub’a eklerken yalnızca kaynak dosyaları paylaş. Kişisel defter yedeğini depoya koyma.

## Android APK

Android 8.0 veya üzeri. Arayüz APK içinde gelir ve internetsiz açılır.

**Bildirimleri aç** düğmesiyle izin ver. Android, vade ve hesap kesim günü saat 09.00 civarında uyarı verir. Pil yönetimi teslimi geciktirebilir. Bildirimden veya takvim satırındaki **Ertele** düğmesinden 1 saat ya da ertesi gün 09.00’a ertele. Vade tarihi değişmez. Uygulama ayarlarından zorla durdurulursa yeniden başlatana kadar bildirimler durabilir.

Android ve web defterleri ayrı saklanır. Kayıt taşımak için **Veri ve yedekleme** menüsünden aldığın JSON dosyasını diğerinde yükle.

Android Studio'da `android/` klasörünü açabilirsin. Komut satırında JDK 17+, Android SDK Platform 36 ve `ANDROID_HOME` gerekir. Windows derlemesi:

```powershell
cd android
.\gradlew.bat :app:assembleDebug
```

Deneme APK’sı `android/app/build/outputs/apk/debug/app-debug.apk` konumuna çıkar. `:app:assembleRelease` imzasız sürüm üretir. Dağıtıma sunulan APK, aynı uygulamayı güncelleyebilmek için mevcut sürüm anahtarıyla imzalanmalıdır.

Android emülatöründe ana akış testi:

```powershell
.\gradlew.bat :app:assembleDebug :app:assembleDebugAndroidTest
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell pm grant app.vadedefteri.debug android.permission.POST_NOTIFICATIONS
adb shell am instrument -w -r app.vadedefteri.debug.test/app.vadedefteri.SmokeInstrumentation
```

## Ürün referansları

- [Rocket Money](https://help.rocketmoney.com/en/articles/3117398-where-can-i-view-my-subscriptions-and-bills) · ödeme listesi ve takvim
- [Subby](https://subby.online/) · elle ödeme takibi
- [MapSub](https://mapsub.com/subscription-tracker/) · tarayıcıda saklama ve dosya yedeği

Newsreader yazı tipi [SIL Open Font License](assets/fonts/OFL.txt) ile dağıtılır.
