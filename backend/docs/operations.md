# Operasional demo lokal

[Panduan pemulihan dan kesiapan mainnet](readiness.md) memuat skenario gangguan, batas verifikasi, dan kriteria sebelum penggunaan dana riil. `npm run test:recovery` menguji pemulihan database sintetis, percobaan ulang saat relayer pulih, dan finalisasi tertunda tanpa mengirim transaksi.

## Lingkungan

- Jalankan aplikasi dari root. `npm run web:db` menyiapkan cluster privat dan menerapkan migrasi tanpa menghapus laporan. `npm run web:db:stop` menghentikan cluster itu. Untuk menyalakannya lagi jalankan `npm run web:db`.
- Pengaturan bawaan memakai `127.0.0.1:3097` serta socket PostgreSQL lokal dengan autentikasi peer. `CIPHERBOUNTY_DATABASE_URL` mengganti target migrasi dan koneksi web. Pastikan variabel tersebut kosong untuk tes database terisolasi dan perintah retensi. `CIPHERBOUNTY_ORIGIN` mengikat sesi ke origin tepat bila diperlukan dalam pengujian.
- `CIPHERBOUNTY_LOG_RPC` hanya mengganti penyedia log historis untuk indexer. Gunakan sumber chain 97 yang dapat membaca rentang blok historis serta hash blok. Jangan merekam URL yang memuat kredensial.
- `npm run web:build` menyalin worker dari paket SDK lokal lalu membuat build produksi. Gunakan `npm run web:start` setelah build. Jika mengubah source, hentikan server sebelum membangun ulang. `npm run web:dev` dapat digunakan selama pengembangan.
- Tes menggunakan Chrome. Pilih `PLAYWRIGHT_CHANNEL=chromium` bila Chromium Playwright sudah terpasang. `CB_SCREENSHOTS` dapat menunjuk direktori privat di luar repo. Hindari menyimpan tangkapan layar passphrase, signature, laporan atau saldo privat saat membuat bukti publik.

## Sinkronisasi dan pemulihan

1. Jalankan `npm run web:index` dan periksa checkpoint per alamat. Rentang log berukuran maksimal 4.500 blok. Setiap batch memeriksa chain, hash blok, identitas escrow dan tiga konfirmasi. Hanya log klaim dengan hasil sukses yang berhak menandai bukti payout.
2. Program menyimpan pointer receipt jika browser menerima konfirmasi lebih dulu. Saat sebuah rentang melewatkan receipt yang masih kanonis, sinkronisasi menahan checkpoint dan mempertahankan pointer. Ulangi dari checkpoint dengan sumber log lengkap. Bila hash checkpoint berubah, proyeksi event untuk escrow itu dibangun ulang.
3. Saat RPC status gagal, detail publik tetap menampilkan kebijakan dan mencoba memuat riwayat. Daftar parsial diberi label. Workspace privat V2 memerlukan kesepakatan penugasan pada head dan blok dengan tiga konfirmasi. Hindari memproses informasi triase yang belum dikonfirmasi.
4. Bila transaksi telah terkirim, baca hash asli dan `pendingId`. Gunakan finalisasi operasi yang sama. Periksa `statusOf`, penerima dan event final sebelum menyimpulkan payout telah selesai. Jangan mengirim dana pengganti hanya berdasarkan timeout.
5. `web:seed:lab` dan `web:seed:release` hanya memulihkan metadata publik contoh. Untuk program sendiri, simpan policy lengkap, hash deploy, alamat escrow dan cadangan PostgreSQL terenkripsi. Log blockchain tidak berisi isi laporan, persetujuan kunci atau naskah kebijakan. Pulihkan database ke cluster lokal terpisah, periksa versi dan jalankan ulang migrasi serta indexer sebelum beralih.

## Kunci dan akses tim

Tiap wallet memiliki satu kunci laporan per escrow. Gunakan passphrase unik. Simpan file `.asc` terenkripsi dan passphrase di tempat terpisah dengan akses terbatas. Tim perlu menentukan penjaga cadangan dan cara menyetujui pemulihan sebelum memakai suatu wallet. Aplikasi tidak menyediakan pemulihan terpusat atau pembagian rahasia antarpemegang kunci.

Uji pemulihan dalam profil browser bersih dengan escrow dan wallet yang sama. Setelah **Restore key**, cocokkan fingerprint, buka laporan sintetis dan kunci lagi. Jika backup atau passphrase hilang, server tidak bisa melakukan reset. Pergantian triager pada V2 memerlukan wallet baru, penerimaan peran, persetujuan kunci sponsor dan pembagian ulang oleh penulis. Kunci wallet sponsor kontrak tidak bisa diganti melalui aplikasi. V1 juga memiliki triager tetap.

## Retensi dan penghapusan

Tidak ada penghapusan laporan terjadwal. Sebelum melakukan pembersihan, tetapkan batas tanggal untuk program tersebut berdasarkan kebutuhan tim. Tinjau sengketa, kewajiban penyimpanan, salinan di perangkat dan backup. Operator lokal dapat melindungi laporan tertentu dengan menetapkan `reports.retention_hold` menjadi `true` pada baris yang sesuai dengan `vault` dan `id` dalam transaksi database. Verifikasi hanya satu baris terpilih. Lepas perlindungan dengan persetujuan penanggung jawab setelah kasus selesai.

Perintah ini **hanya menghitung** kandidat yang lebih lama dari tengah malam UTC tanggal pilihan. Contoh berikut memakai tanggal sebelum program demo dibuat.

```sh
npm run web:retention -- 0x95eac5E045B0131B9e2ae81D82e2EE1A04dA22AB 2024-04-01
```

[Implementasi](../server/retention.ts) membatasi kandidat ke `Rejected`, `Duplicate`, atau `Closed` dengan bukti pembayaran terindeks. Consent harus sudah kedaluwarsa sebelum batas. Kasus dengan catatan baru, draf, publikasi atau penahanan tidak disertakan. Preview mencetak jumlah per status dan digest jika ada kandidat. Identitas laporan tidak dicetak.

**Langkah permanen, khusus operator lokal.** Hanya jika penghapusan disetujui, jalankan perintah yang sama dengan tambahan `--apply <digest-dari-preview>`. Proses mengunci tabel terkait, menghitung ulang kandidat lalu menolak digest yang berubah. Penghapusan mencakup laporan terpilih, catatan terkait dan riwayat privatnya. Kunci publik, kebijakan, event chain dan backup eksternal tidak ikut dihapus. Ini penghapusan logis dari tabel aktif, tanpa jaminan penghapusan fisik dari WAL, backup atau perangkat. [Tes retensi](../../frontend/tests/retention.test.mjs) berjalan pada database sementara.

## Sengketa dan insiden

- Jika keputusan diperselisihkan, lindungi laporan dari penghapusan dan tunda publikasi. Gunakan riwayat revisi, persetujuan dan transaksi publik untuk menelusuri urutan kejadian. Pihak yang berhak membuka isi melakukan pemeriksaan terpisah. Jangan memasukkan laporan teknis ke issue publik.
- Bila kunci dicurigai bocor, hentikan akses aplikasi lokal, akhiri sesi terkait, amankan salinan bukti yang diperlukan dan periksa izin operator. Batalkan izin yang tidak lagi diperlukan dengan wallet berwenang. Nilai batas waktu reservasi sebelum memutuskan penutupan intake permanen.
- Untuk kesalahan publikasi, batasi akses ke instalasi lokal dan koordinasikan penanganan dengan kedua pihak. Setelah terbit, UI tidak mendukung pembatalan publikasi. Salinan yang sudah diunduh mungkin tetap ada.
- Insiden pada kontrak atau kegagalan KMS yang berkepanjangan memerlukan pemeriksaan independen. Tidak ada akses admin untuk melewati bukti Zama, mengubah penerima atau membatalkan transaksi yang final. Kontrak tidak menyediakan arbitrase sengketa.
- Sebelum menerima data nyata, tinjau implementasi kontrak dan pengelolaan kunci secara independen, uji pemulihan backup, tentukan kebijakan retensi, dan siapkan kanal insiden privat serta proses sengketa yang disepakati.
