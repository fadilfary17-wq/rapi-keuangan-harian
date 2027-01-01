# Keuangan Fadil

Aplikasi web pencatat keuangan pribadi berbahasa Indonesia. Data baru dimulai kosong: pemasukan, pengeluaran, saldo target, grafik, dan tabel semuanya Rp 0 atau menampilkan empty state. Tidak ada transaksi, saldo awal, atau target tabungan demo.

## Isi aplikasi

- Ringkasan pemasukan, pengeluaran, selisih kas, saldo tabungan, dan kas bersih.
- Transaksi pemasukan/pengeluaran dengan tanggal, kategori, akun, nominal IDR, dan catatan; tersedia edit, hapus, filter bulan atau rentang tanggal, rekap harian/kategori, serta CSV.
- Target tabungan dengan saldo awal Rp 0, setoran, penarikan, dan riwayat mutasi.
- Grafik Chart.js untuk enam bulan dan komposisi pengeluaran.
- Mode lokal kosong menggunakan `localStorage` bila URL dan token Apps Script belum diisi.

**Definisi kas bersih:** pemasukan − pengeluaran − (setoran tabungan − penarikan tabungan) pada bulan yang dipilih. Setoran dan penarikan dianggap perpindahan antara kas dan tabungan. **Total tabungan** adalah jumlah saldo saat ini semua target, tanpa batas bulan.

Kategori bawaan yang tampil di form hanya saran pilihan (bukan transaksi atau isi Sheet awal). Sheet `Categories` tetap hanya berisi header sampai pengguna memakai atau menambahkan kategori. Kategori yang digunakan dalam transaksi akan dicatat otomatis.

## Jalankan secara lokal

Buka `index.html` langsung di browser, atau jalankan server statis dari folder ini, misalnya:

```bash
python -m http.server 8000
```

Lalu buka `http://localhost:8000`. Tanpa URL dan token, aplikasi memakai penyimpanan lokal browser. Data lokal tidak otomatis dikirim atau digabung saat berpindah ke Spreadsheet.

## Siapkan Google Spreadsheet dan Apps Script

1. Buat Google Spreadsheet kosong. Buka **Extensions → Apps Script** agar proyek terikat ke spreadsheet itu.
2. Ganti isi `Code.gs` dengan [apps-script/Code.gs](apps-script/Code.gs), lalu simpan. Saat permintaan pertama diterima, script otomatis membuat empat sheet berikut jika belum ada dan menulis header saja:

   | Sheet | Kolom |
   | --- | --- |
   | `Transactions` | `id, date, type, category, account, amount, note, created_at` |
   | `SavingsGoals` | `id, name, target_amount, current_amount, deadline, status, updated_at` |
   | `SavingsLogs` | `id, goal_id, type, amount, account, note, created_at` |
   | `Categories` | `name, type` |

3. Di Apps Script buka **Project Settings → Script Properties**, lalu tambahkan:
   - `API_TOKEN`: token acak rahasia minimal 24 karakter. Buat sendiri, misalnya dengan password manager. Jangan commit token ke repo. Backend juga menerima `RAPI_ACCESS_TOKEN` lama bila properti itu sudah digunakan proyek sebelumnya.
   - `SPREADSHEET_ID`: opsional untuk proyek Apps Script yang tidak terikat ke Spreadsheet. Ambil ID dari URL spreadsheet. Untuk script terikat, properti ini dapat dikosongkan.
4. Deploy lewat **Deploy → New deployment → Web app**. Pilih **Execute as: Me**. Pilih akses yang memungkinkan browser pengguna memanggil web app (biasanya **Anyone** bila tersedia), lalu selesaikan otorisasi Google. Validasi token aplikasi tetap diberlakukan oleh server.
5. Salin URL deployment berakhiran `/exec`. URL tersebut tidak perlu ditempel ke kode sumber.
6. Buka **Pengaturan** di aplikasi, isi URL Web App dan `API_TOKEN`, lalu pilih **Simpan & hubungkan**. URL dan token disimpan di `localStorage` browser pengguna. Jangan membagikan token atau memasukkannya ke screenshot publik.

Untuk perubahan `Code.gs` setelah deploy: **Deploy → Manage deployments → Edit → New version → Deploy**. URL Web App biasanya tetap sama.

### Penanganan JSON dan CORS

Pembacaan memakai JSONP (`doGet`, callback dibatasi ke nama fungsi aman), sehingga browser dapat membaca hasil dari Apps Script tanpa menambahkan token ke file repo. Penulisan memakai `POST` dengan body JSON bertipe `text/plain` dan `mode: no-cors`, lalu aplikasi membaca ulang lewat JSONP untuk memastikan perubahan tercatat. Pola ini menghindari preflight CORS dan tidak mengandalkan body respons redirect Apps Script. Backend memvalidasi token di setiap request.

Token untuk JSONP dikirim sebagai parameter URL ke Google Apps Script. Gunakan token khusus aplikasi ini, jaga URL deployment dan token, serta ganti token di Script Properties dan Settings jika token perlu dirotasi. Akses `Anyone` berarti perlindungan endpoint bergantung pada kerahasiaan token.

Backend memakai lock saat mutasi, memvalidasi jenis/nominal/tanggal, mencegah ID transaksi/goal/log ganda, dan menolak penarikan melebihi saldo target. Saldo awal goal selalu dipaksa menjadi `0` oleh server. Jika sheet lama ber-header `Transactions: id, date, type, category, amount, note` atau `Categories: name`, backend memigrasikan strukturnya sambil mempertahankan baris yang ada; kolom akun/waktu transaksi lama dibiarkan kosong.

## Deploy ke GitHub Pages

1. Buat repository GitHub dan unggah isi folder ini (termasuk `index.html`, `assets/`, `apps-script/`, `README.md`, dan `.gitignore`) ke branch utama.
2. Di repository buka **Settings → Pages**. Pada **Build and deployment**, pilih **Deploy from a branch**, branch `main`, folder `/ (root)`, lalu **Save**.
3. Buka URL Pages yang diberikan GitHub dan isi koneksi di halaman Pengaturan. Pengaturan koneksi tersimpan pada browser/origin tersebut, bukan di commit.

Chart.js dan font dimuat dari CDN, jadi browser memerlukan akses internet untuk grafik dan font. Form serta data lokal tetap tersedia tanpa konfigurasi backend; chart menyampaikan status kosong saat nilainya nol.

## Keamanan dan batasan

- Jangan simpan URL, token, atau data pribadi pengguna dalam commit.
- `localStorage` bersifat per-browser dan per-origin; hapus data situs di browser dapat menghapus data lokal.
- Web App URL harus berakhir `/exec`, bukan URL editor atau `/dev`.
- Jika spreadsheet mengubah nama atau susunan header, backend sengaja menolak request supaya kolom tidak tertulis salah.
