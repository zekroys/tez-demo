# YeniTEZ — GitHub Pages web demo (test sürümü)

Orijinal Demo_V2 değişmez. Bu klasörü YeniTEZ/Demo_Web olarak açın. Python 3.10+ ve Node.js 22 (Vite 7 için en az 22.12) gerekir.

PowerShell (Demo_Web içinden):

```powershell
python .\export_data.py ..\Demo_V2\data\demo_posthoc_v1.sqlite3
python .\verify_export.py ..\Demo_V2\data\demo_posthoc_v1.sqlite3
python .\export_startup.py
npm install
npm run build
python .\prepare_runtime.py
python -m http.server --bind 0.0.0.0 --directory dist 4173
```

Terminalde verilen URL'yi açın. Aynı Wi-Fi'daki telefonda bilgisayarın yerel IP adresi ve gösterilen port ile deneyin. Genel Bakış’ın başlangıç tahmini ve bulguları yayımlanan arşivden üretilen küçük bir JSON dosyasından okunur. GitHub Actions bu dosyayı arşivle karşılaştırır. Diğer sorgular gerektiğinde Pyodide, SQLite ve temel arşiv siteyle aynı adresten yüklenir. Tahmin blokları ile tek tahmine ait açıklama arşivi yalnızca ilgili sorgu yapıldığında alınır. Yerel CPU/CUDA çıkarımı desteklenmez. Arşivden yapılan gösterim gerçek zamanlı model çalıştırma değildir.

Yayınlamadan önce danışmanın arşiv verilerini herkese açık yayınlama iznini alın. GitHub deposunda bu klasörün içeriğini Git ile yükleyin (orijinal SQLite, sanal ortam, tez klasörü veya yedekleri yüklemeyin). Settings > Pages > Source > GitHub Actions seçin. main dalına push yapıldığında workflow derler ve yayımlar. URL kesinleşince QR oluşturun.

## Doğrulama
Orijinal yüklenen veri tabanı ile 4215 tahmin bloğu, diğer 14 tablo ve 101 API yanıtı yerel CPython üzerinde birebir eşleşti. Statik veri toplamı 236.40 MiB. TypeScript ve üretim derlemesinden sonra masaüstü kontrolleri için `npm test` çalıştırın. Mobil tarayıcı kontrolleri için Chromium ve WebKit kurulu ortamda `DEMO_MOBILE=1` ile `android-chrome` ve `ios-webkit` projelerini çalıştırın. Bu projeler Android ve iPhone tarayıcı profillerini kullanır.
