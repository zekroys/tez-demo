# YeniTEZ — GitHub Pages web demo (test sürümü)

Orijinal Demo_V2 değişmez. Bu klasörü YeniTEZ/Demo_Web olarak açın. Python 3.10+ ve Node.js 22 (Vite 7 için en az 22.12) gerekir.

PowerShell (Demo_Web içinden):

```powershell
python .\export_data.py ..\Demo_V2\data\demo_posthoc_v1.sqlite3
python .\verify_export.py ..\Demo_V2\data\demo_posthoc_v1.sqlite3
npm install
npm run build
npx vite preview --host 0.0.0.0
```

Terminalde verilen URL'yi açın. Aynı Wi-Fi'daki telefonda bilgisayarın yerel IP adresi ve gösterilen port ile deneyin. Pyodide 0.28.3 ve sqlite3 paketi jsDelivr üzerinden alınır; internet gerekir. İlk açılışta Python runtime ve 15 MiB sıkıştırılmış temel arşiv yüklenir. XAI ayrıntıları ayrıca yüklenir. Tahmin blokları yalnızca sorgu gerektiğinde alınır. Yerel CPU/CUDA çıkarımı desteklenmez. Arşivden yapılan gösterim gerçek zamanlı model çalıştırma değildir.

Yayınlamadan önce danışmanın arşiv verilerini herkese açık yayınlama iznini alın. GitHub deposunda bu klasörün içeriğini Git ile yükleyin (orijinal SQLite, sanal ortam, tez klasörü veya yedekleri yüklemeyin). Settings > Pages > Source > GitHub Actions seçin. main dalına push yapıldığında workflow derler ve yayımlar. URL kesinleşince QR oluşturun.

## Doğrulama
Orijinal yüklenen veri tabanı ile 4215 tahmin bloğu, diğer 14 tablo ve 101 API yanıtı yerel CPython üzerinde birebir eşleşti. Statik veri toplamı 236.40 MiB. npm registry DNS erişimi bu çalışma ortamında başarısız olduğundan React derlemesi, Pyodide tarayıcı çalışması ve iOS/Android testleri yapılmadı. Bu nedenle üretim sürümü olarak değil test adayı olarak kullanın.
