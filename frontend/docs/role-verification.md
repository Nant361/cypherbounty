# Verifikasi login dan dashboard CipherBounty

Pemeriksaan ini mencakup login, perpindahan peran dan dashboard lokal pada BSC Testnet. [Panduan penggunaan](web.md) menjelaskan cara membuka tiap peran. [Rencana implementasi](superpowers/plans/2026-12-20-role-dashboards.md) mencatat keputusan desain.

## Hasil pemeriksaan

Build produksi lokal, TypeScript, ESLint dan `git diff --check` lulus. Seluruh 153 tes dalam sepuluh rangkaian lulus tanpa ada yang dilewati. Pengulangan tes yang sama hanya dihitung sekali.

| Perintah | Lulus |
| --- | ---: |
| `npm run test:web` | 31 |
| `npm run test:web:db` | 13 |
| `npm run test:web:roles` | 35 |
| `npm run test:web:browser` | 45 |
| `npm run test:web:lab` | 8 |
| `CB_VERIFY_LIVE=1 npm run test:web:guide` | 10 |
| `npm run test:web:release` | 8 |
| `npm run test:web:offline` | 1 |
| `npm run test:web:disclosure` | 1 |
| `npm run test:web:v2` | 1 |

## Alur yang diuji

| Jalur | Interaksi dan hasil yang diperiksa | Bukti yang bisa dijalankan ulang |
| --- | --- | --- |
| Pilih peran | Buka Log in dan periksa bahwa opsi wallet belum muncul. Pilih satu dari tiga peran, hubungkan Browser wallet, lalu cocokkan URL dan menu dashboard. Coba kembali ke pilihan peran dari tautan laporan dan cek bahwa alamatnya tetap utuh. | [my-work](../tests/my-work.test.mjs) |
| Banyak program | Pilih Customer atau Triager dengan dua penugasan. Buka Lab, pindah ke Sandbox lalu kembali ke Lab. Cek peran, judul tab dan alamat program tanpa tanda tangan tambahan. | [lab](../tests/lab.test.mjs) |
| Tautan lama | Pilih Customer dengan wallet Triager, muat ulang, lalu periksa tautan pemulihan. Buka undangan dari workspace yang sama dan periksa bahwa penerima hanya bisa meninjau penugasan. | [my-work](../tests/my-work.test.mjs), [assignment-change](../tests/assignment-change.test.mjs) |
| Sesi wallet | Tanda tangani satu pesan lokal, buka Customer, Triager dan Researcher, lalu Disconnect. Perpindahan peran tidak meminta tanda tangan kedua. | [api](../tests/api.test.mjs) |
| Batas peran | Uji wallet pemilik sebagai Researcher dan wallet Triager di beranda, katalog, menu, URL langsung dan saat memuat ulang. Pastikan formulir Customer tetap tertutup jika sesi di tab lain berubah atau perpindahan peran gagal. | [my-work](../tests/my-work.test.mjs), [roles](../tests/roles.test.mjs) |
| API privat | Uji ketiga peran pada rute Sandbox dan rute dengan alamat escrow. Periksa pendaftaran program, akses laporan, kunci, keputusan dan pencatatan transaksi. Coba ganti peran setelah sesi kedaluwarsa. | [api](../tests/api.test.mjs) |
| Akses | Coba halaman peran lain, ganti wallet, periksa undangan yang berakhir dan muat ulang setelah pergantian triager. Alat privat menghilang saat penugasan berakhir. | [my-work](../tests/my-work.test.mjs), [assignment-change](../tests/assignment-change.test.mjs) |
| Customer | Buka Funding, salin undangan, buka pengaturan triager, pilih laporan di Overview, isi alokasi, kembali ke laporan, periksa deposit tertunda, refund dan riwayat pembayaran. | [customer-home](../tests/customer-home.test.mjs), [workflows](../tests/workflows.test.mjs) |
| Triager | Aktifkan enkripsi, buka kotak masuk, pilih filter, mulai review, periksa riwayat, pisahkan persetujuan yang kedaluwarsa dan kunci kembali laporan. | [triage-home](../tests/triage-home.test.mjs) |
| Researcher | Pilih Needs action, ubah filter status, lihat Rewards dan Private reputation, buka Settings dan Drafts, lalu pulihkan akses penyimpanan lokal. | [research-home](../tests/research-home.test.mjs) |
| Persetujuan | Periksa teks Customer di dua pesan baru. Muat persetujuan kunci lama. Gabungkan persetujuan publikasi lama dan baru untuk revisi yang sama. Periksa penolakan saat digest berbeda. | [envelope](../tests/envelope.test.mjs), [lifecycle](../tests/lifecycle.test.mjs) |
| V2 | Pulihkan draf Researcher dalam mode baca saat wallet menjadi Triager. Pastikan isi dan lampiran tetap tersedia tanpa tombol kirim. Uji juga pengiriman laporan, review, revisi reward, klaim, pencatatan privat, konfirmasi perbaikan dan persetujuan publikasi. | [v2-integration](../tests/v2-integration.test.mjs) |

Tes browser menggunakan Chrome dengan wallet uji lokal. Alur V2 memakai adaptor Zama lokal dan transaksi simulasi. Tes publik membaca tujuh bukti transaksi BSC Testnet yang sudah ada. Tidak ada transaksi baru, deployment atau penggunaan wallet pribadi. Persetujuan lama hanya dibaca untuk memverifikasi data tersimpan.

Pemeriksaan tambahan di luar hitungan tes memakai [simulasi pemulihan PostgreSQL](../../backend/scripts/benchmark-restore.mjs). Seluruh 20 pemulihan mempertahankan 128 laporan sintetis beserta riwayatnya. Sesi login dan tantangan tanda tangan tetap kosong setelah pemulihan.

## Pemeriksaan Antislop

Acuan visual mengikuti [Geist di Design Systems Surf](https://designsystems.surf/design-systems/vercel) dan [tipografi Geist](https://vercel.com/geist/typography). Pemeriksaan otomatis memakai [layout dan axe](../tests/checks.mjs). Hasil berlaku untuk layar dan interaksi yang diuji di Chrome.

### Ketentuan utama

- R-02 PASS. Teks baru di login, navigasi dan dashboard sudah diperiksa untuk tanda pisah panjang.
- R-03 PASS. Pemeriksa lebar halaman menguji batas elemen dan target sentuh pada 320 dan 390 piksel. Pemilih program mendapat satu baris penuh.
- R-17 PASS. Jumlah laporan dan otorisasi berasal dari status yang dibaca aplikasi. Saat data belum lengkap, angka yang belum pasti disembunyikan.
- R-18 PASS. Halaman menggunakan data pekerjaan pengguna dan tidak menampilkan testimoni.
- R-23 PASS. Logo lama dipertahankan. Tiga tujuan login mengikuti permintaan pemilik produk.
- R-24 PASS. Pengujian navigasi membuka tujuan My work, My reports, Rewards, program dan undangan.
- R-25 PASS. Pemeriksaan axe pada dialog, halaman login dan panel tiap peran mencakup kontras teks.
- R-26 PASS. Pilihan peran mengubah rute, filter mengubah daftar dan tombol Check assignments membaca ulang penugasan.
- R-27 PASS. Registry yang gagal menampilkan Retry. Customer tanpa program mendapat Create program. Triager tanpa penugasan bisa memeriksa undangan. Antrean yang belum selesai dibaca menampilkan status pemuatan.
- R-28 PASS. Bantuan muncul sesuai masalah wallet atau penugasan. Halaman baru tidak berisi FAQ.
- R-32 PASS. Tab memindahkan fokus, Enter membuka tindakan dan Escape menutup menu. Fokus terlihat melalui garis luar dan berpindah ke panel setelah tombol asal hilang.
- R-33 PASS. Komponen dan aturan CSS ditulis langsung di berkas sumber.
- R-34 PASS. Pengujian memakai tema terang dan gelap, termasuk menu ponsel dan tampilan dashboard.
- R-35 PASS. Build produksi lokal dijalankan. Tabel interaksi di atas menghubungkan alur yang diuji dengan kode pengujian.
- R-36 PASS. Teks biaya membedakan tanda tangan login dari transaksi tBNB. Klaim terkait privasi mengikuti akses tiap peran.
- R-37 PASS. Arah visual dan intensitas ditetapkan sebelum pengerjaan dengan acuan Geist dan navigasi aplikasi saat ini.
- R-38 PASS. Program uji, contoh dan data transaksi dipisahkan. Data contoh untuk verifikasi interaksi berada di tes.
- R-39 PASS. Tautan, tombol dan select memakai elemen native dengan label. Pemeriksa menguji satu H1, bahasa dokumen, judul, alt dan target 44 piksel di ponsel. CSS menghormati reduced motion.
- R-40 PASS. Halaman baru memakai ikon berdimensi tetap. Teks status menempati area kerja saat data dimuat. Tidak ada gambar utama atau skrip eksternal tambahan.

### Tujuan visual

- R-01 PASS. Permukaan netral menjaga fokus pada pekerjaan yang perlu tindakan.
- R-04 PASS. Ikon wallet, salin dan refresh mengikuti tindakan yang sudah dikenal di aplikasi.
- R-06 PASS. Geist Sans untuk navigasi dan instruksi. Geist Mono membantu membandingkan alamat wallet.
- R-07 PASS. Latar polos menjaga keterbacaan data. Grid dipakai untuk navigasi responsif.
- R-08 PASS. Chevron membedakan tautan pilihan peran yang membuka layar berikutnya.
- R-09 PASS. Penanda status menunjukkan apakah program menerima laporan.
- R-10 PASS. Menu dan panel menggunakan permukaan solid agar teks latar tidak mengganggu.
- R-12 PASS. Garis tepi memisahkan bagian. Penanda inset menunjukkan bagian aktif.
- R-13 PASS. Penekanan bergantung pada kontras teks dan garis, tanpa efek cahaya.
- R-14 PASS. Tiga baris login memiliki bobot setara karena ketiganya merupakan pilihan sejajar. Isi dashboard menyesuaikan pekerjaan tiap peran.
- R-19 PASS. Transisi kontrol singkat memberi umpan balik hover dan tekan. Daftar dapat dibaca segera.
- R-22 PASS. Tampilan pengelolaan memakai baris tugas dan status. Tidak ada ilustrasi tambahan.

### Intensitas dan ritme

- PASS. ENERGY 1, RHYTHM 2, MOTION 1.
- PASS. Permukaan tenang, perbedaan ukuran judul dan baris data, serta perubahan visual singkat sesuai pengaturan ini.
- PASS. Fokus layar adalah pilihan peran, alokasi tertunda, antrean review atau tindak lanjut laporan.
- PASS. Jarak antarkelompok membedakan kontrol program, navigasi dan isi tugas.
- PASS. Hijau dipakai untuk status positif. Peringatan tetap memakai warna semantik aplikasi.
- PASS. Nama program, alamat ringkas dan tanda bagian aktif berulang di tampilan peran.
- PASS. Acuan desain ditetapkan di rencana sebelum komponennya diterapkan.

### Konsistensi dan kualitas

- C-1 PASS. Menu samping desktop dan grid dua kolom di ponsel menjaga tindakan utama tetap terlihat.
- C-2 PASS. Kontrol login, pilihan program dan pemulihan data terhubung ke rute atau operasi aplikasi.
- C-3 PASS. Setiap bagian berisi tugas, status atau keputusan yang relevan bagi peran yang dipilih.
- C-4 PASS. Kasus yang diuji mencakup pergantian akun, gangguan registry, penyimpanan terblokir, navigasi keyboard dan perangkat kecil.
- C-5 PASS. Angka yang ditampilkan bersumber dari laporan, registry atau transaksi. Batas simulasi dicatat di atas.
- R-05 PASS. Alur bergerak dari pilihan peran ke daftar pekerjaan dan rincian sesuai kebutuhan.
- R-11 PASS. Radius 12 piksel mengelompokkan pilihan login. Kontrol navigasi menggunakan 8 piksel dan penanda status bersudut bulat.
- R-15 PASS. Tindakan menyebut tujuan seperti Open customer dashboard, Fund program dan Check report key.
- R-16 PASS. Deskripsi peran memakai kata kerja yang menjelaskan tugas dan objeknya.
- R-20 PASS. Sidik jari kunci, penugasan triager dan alokasi reward terhubung ke program yang dipilih.
- R-21 PASS. Tema awal mengikuti pengaturan tersimpan. Pengguna bisa mengganti tema dari footer.
- R-29 PASS. Palet memakai permukaan, tinta dan garis netral dengan aksen status positif.
- R-30 PASS. Struktur kerja mengikuti kebutuhan CipherBounty dengan komponen aplikasi sendiri.
- R-31 PASS. Judul menunjukkan peran, angka rata membantu membaca antrean, dan spasi membedakan kelompok pekerjaan.
